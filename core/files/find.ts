import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { lstat } from 'node:fs/promises';
import type { Kind, Mark, NameHit } from '../../protocol/files.ts';
import { Refusal } from '../refusal.ts';
import { askGit, firstOf, walk, wellKnown } from './list.ts';
import { isVersionControl, type Places, type Room } from './places.ts';

interface Names {
  paths: string[];
  /** Not when there are more than are looked at. */
  complete: boolean;
  index: Index;
}

const keptFor = 15_000;

/** The names of all files of a project, made when somebody looks for one and forgotten soon after. */
export function createNames({ most = 200_000, longest = 10_000 } = {}) {
  const kept = new Map<Room, Promise<Names>>();

  async function make(room: Room): Promise<Names> {
    const { paths, complete } = await namesIn(room, most, longest);
    return { paths, complete, index: await indexOf(paths) };
  }

  return {
    of(room: Room): Promise<Names> {
      const there = kept.get(room);
      if (there) return there;
      const made = make(room);
      kept.set(room, made);
      const forget = () => void kept.delete(room);
      made.then(() => setTimeout(forget, keptFor).unref(), forget);
      return made;
    },
  };
}

/** The files under a folder without the ignored ones. */
export async function namesIn(folder: string, most: number, longest = Infinity): Promise<Pick<Names, 'paths' | 'complete'>> {
  const byGit = await inGit(folder, most);
  // Nothing: also when a repository above ignores this whole folder.
  return byGit?.paths.length ? byGit : byWalk(folder, most, longest);
}

/** What Git keeps and what is new, also of repositories within; null without Git. */
async function inGit(folder: string, most: number): Promise<{ paths: string[]; complete: boolean } | null> {
  const said = await askGit(folder, ['ls-files', '-z', '--cached', '--stage', '--others', '--exclude-standard']);
  if (said === null) return null;
  const paths = new Set<string>();
  let complete = true;
  for (const line of said.split('\0')) {
    if (line === '') continue;
    if (paths.size >= most) return { paths: [...paths], complete: false };
    // What is new comes as its name alone, a file in conflict comes up to three times.
    const [, mode, kept] = line.match(/^(\d{6}) [0-9a-f]+ \d\t(.*)$/s) ?? [];
    const name = kept ?? line;
    if (mode !== '160000' && !name.endsWith('/')) {
      paths.add(name);
      continue;
    }
    const way = name.replace(/\/$/, '');
    const inner = await inGit(path.join(folder, way), most - paths.size);
    // A submodule that was never fetched has no Git of its own, and the one above would answer in its place.
    for (const one of inner?.paths ?? []) paths.add(`${way}/${one}`);
    complete &&= inner?.complete ?? true;
  }
  return { paths: [...paths], complete };
}

async function byWalk(room: Room, most: number, longest: number): Promise<{ paths: string[]; complete: boolean }> {
  const until = performance.now() + longest;
  const isSystem = (way: string) => room === '/' && ['proc', 'sys', 'dev'].includes(way);
  const paths: string[] = [];
  for await (const way of walk(room, (name, inside) => !wellKnown.has(name) && !isVersionControl(name) && !isSystem(inside))) {
    if (paths.length >= most || performance.now() > until) return { paths, complete: false };
    paths.push(way);
  }
  return { paths, complete: true };
}

/** Names made ready to be searched: files first, then the folders they lie in. */
interface Index {
  paths: string[];
  files: number;
  folded: string[];
  /** Which letters and digits a name holds at all, a bit for each letter and for two digits: most names are ruled out by this alone. */
  letters: Int32Array;
}

/** In pieces, so that the core answers others in between. */
export async function indexOf(files: string[]): Promise<Index> {
  const folders = new Set<string>();
  for (const file of files) {
    for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
      const folder = file.slice(0, at);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  const paths = [...files, ...folders];
  const folded: string[] = [];
  const letters = new Int32Array(paths.length);
  for (const [n, name] of paths.entries()) {
    folded.push(fold(name));
    letters[n] = lettersOf(folded[n]!);
    if (n % 20_000 === 19_999) await setImmediate();
  }
  return { paths, files: files.length, folded, letters };
}

/** Without case and accents; both ways of storing an accent give the same. */
function fold(text: string): string {
  if (/^[\0-\x7f]*$/.test(text)) return text.toLowerCase();
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd');
}

function lettersOf(folded: string): number {
  let bits = 0;
  for (let at = 0; at < folded.length; at++) {
    const code = folded.charCodeAt(at);
    if (code >= 97 && code <= 122) bits |= 1 << (code - 97);
    else if (code >= 48 && code <= 57) bits |= 1 << (26 + ((code - 48) >> 1));
  }
  return bits;
}

/** The names that fit best. Each word has to be found somewhere in the path, by its letters in order. */
export function bestOf({ paths, files, folded, letters }: Index, asked: string, most = 50): NameHit[] {
  const wanted = fold(asked).split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  const needed = lettersOf(wanted.join(''));
  const found: { n: number; score: number }[] = [];
  next: for (let n = 0; n < paths.length; n++) {
    if ((letters[n]! & needed) !== needed) continue;
    let score = -paths[n]!.length / 10 - (n < files ? 0 : 30);
    for (const word of wanted) {
      const fits = fit(word, folded[n]!, paths[n]!);
      if (fits === 0) continue next;
      score += fits;
    }
    found.push({ n, score });
  }
  return firstOf(found, most, (a, b) => b.score - a.score || a.n - b.n).map(({ n }) => ({
    path: paths[n]!,
    kind: n < files ? 'file' : 'folder',
    marks: marksOf(paths[n]!, wanted.flatMap((word) => {
      const places: number[] = [];
      fit(word, folded[n]!, paths[n]!, places);
      return places;
    })),
  }));
}

/** How well a word fits, 0: not at all. The name counts more than the folders, the start of a word more than its middle. */
function fit(word: string, folded: string, name: string, places?: number[]): number {
  const nameAt = folded.lastIndexOf('/') + 1;
  const last = folded.lastIndexOf(word);
  if (last >= 0) {
    const inName = last >= nameAt;
    const first = inName ? folded.indexOf(word, nameAt) : folded.indexOf(word);
    let at = first;
    while (at >= 0 && !beginsWord(folded, name, at)) at = folded.indexOf(word, at + 1);
    const begins = at >= 0;
    if (!begins) at = first;
    const end = at + word.length;
    const isWhole = at === nameAt && (end === folded.length || folded[end] === '.');
    if (places) for (let one = at; one < end; one++) places.push(one);
    return (inName ? 400 : 250) + (begins ? 50 : 0) + (isWhole ? 100 : 0);
  }
  const end = endOfLetters(word, folded, 0);
  if (end < 0) return 0;
  const endInName = nameAt > 0 ? endOfLetters(word, folded, nameAt) : end;
  if (endInName >= 0) return 100 + lettersAt(word, folded, name, nameAt, endInName, places);
  return lettersAt(word, folded, name, 0, end, places);
}

/** Behind the last letter when all of them come one after the other, else -1. */
function endOfLetters(word: string, folded: string, from: number): number {
  let at = from;
  for (let n = 0; n < word.length; n++) {
    at = folded.indexOf(word[n]!, at) + 1;
    if (at === 0) return -1;
  }
  return at;
}

/** 100 when each letter goes on from the one before or begins a word, otherwise the less the further they lie apart. */
function lettersAt(word: string, folded: string, name: string, from: number, end: number, places?: number[]): number {
  let at = from - 1;
  let n = 0;
  const starts: number[] | null = places ? [] : null;
  for (; n < word.length; n++) {
    if (n > 0 && folded[at + 1] === word[n]) at++;
    else {
      do at = folded.indexOf(word[n]!, at + 1);
      while (at >= 0 && !beginsWord(folded, name, at));
      if (at < 0) break;
    }
    starts?.push(at);
  }
  if (n === word.length) {
    places?.push(...starts!);
    return 100;
  }
  // Back from the last one: the nearest that fit.
  let begin = end;
  for (n = word.length - 1; n >= 0; n--) {
    begin = folded.lastIndexOf(word[n]!, begin - 1);
    places?.push(begin);
  }
  return Math.max(1, 90 - (end - begin - word.length));
}

function beginsWord(folded: string, name: string, at: number): boolean {
  if (at === 0) return true;
  const before = folded.charCodeAt(at - 1);
  if (before < 48 || (before > 57 && before < 97)) return true;
  // Capitals are looked up in the name itself; folding may have moved its letters.
  if (folded.length !== name.length) return false;
  const isCapital = (code: number) => code >= 65 && code <= 90;
  return isCapital(name.charCodeAt(at)) && !isCapital(name.charCodeAt(at - 1));
}

function marksOf(name: string, places: number[]): Mark[] {
  /** For each folded letter, where the one it came from stands. */
  const origin: number[] = [];
  let at = 0;
  for (const letter of name) {
    for (let n = fold(letter).length; n > 0; n--) origin.push(at);
    at += letter.length;
  }
  const marks: Mark[] = [];
  for (const place of [...new Set(places)].sort((a, b) => a - b)) {
    const from = origin[place]!;
    // Up to the next letter: an accent stored by itself belongs to the one before it.
    const to = origin.slice(place).find((one) => one > from) ?? name.length;
    const last = marks.at(-1);
    if (last && last[1] >= from) last[1] = to;
    else marks.push([from, to]);
  }
  return marks;
}

/** What a text in a chat names: `src/a.ts:12`, `docs/`, `.\src\a.ts`. */
export async function pointAt(places: Places, room: Room, text: string) {
  const [, name = text, line, column] = text.match(/^(.+?)(?:#L|:)(\d+)(?::(\d+)|-L?\d+)?$/s) ?? [];
  const tries: [string, string?, string?][] = [[text], [name, line, column], [text.replaceAll('\\', '/')], [name.replaceAll('\\', '/'), line, column]];
  let first: unknown;
  for (const [asked, atLine, atColumn] of tries) {
    try {
      const place = await places.at(room, asked);
      const stats = await lstat(place.real);
      const kind: Kind = stats.isDirectory() ? 'folder' : stats.isFile() ? 'file' : 'other';
      return { path: place.path, kind, outside: place.outside, line: atLine ? Number(atLine) : null, column: atColumn ? Number(atColumn) : null };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      first ??= error;
    }
  }
  throw first;
}
