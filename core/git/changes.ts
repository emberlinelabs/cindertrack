import type { Listed, Changes } from '../../protocol/git.ts';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { type Base, baseOf } from './base.ts';
import { noSpace, plainDiff, quick } from './diff.ts';
import { changes, look, type Spot } from './look.ts';
import { exactNames, nameNew, pathspec, withOwnIndex } from './own-index.ts';
import { git, list, minute, RunError } from './run.ts';

export type { Listed, Changes };

const mostFiles = 500;
const largest = 10 * 1024 * 1024;

export type Asked = {
  /** See `baseOf`. */
  base?: string;
  hideSpace?: boolean;
  /** Looks for this text in the differences. */
  text?: string;
};

/** What is different in a folder from its last commit, or from another base: staged or not, one row a file. */
export async function listChanges(spot: Spot, asked: Asked = {}): Promise<Changes> {
  try {
    return await read(spot, asked);
  } catch (error) {
    // A new file went away between two questions to Git.
    if (error instanceof RunError && /did not match any files/.test(error.said)) return read(spot, asked);
    throw error;
  }
}

async function read({ top, within }: Spot, { base: wanted, hideSpace = false, text }: Asked): Promise<Changes> {
  const [place, base, all] = await Promise.all([look(top), baseOf(top, wanted), changes(top, { within, time: quick, size: 512 * 1024 * 1024 })]);
  const isRepository = (file: string) => file.endsWith('/');
  const unknown = all.filter((change) => change.kind === 'untracked').map((change) => change.path);
  const fresh = unknown.filter((file) => !isRepository(file));
  const staged = all.filter((change) => change.added).map((change) => change.path);
  const edits = all.length - unknown.length - staged.length;
  const looked = pick([...fresh, ...staged], mostFiles - edits).taken;
  const [small, large]: [string[], string[]] = [[], []];
  for (const file of fresh) if (looked.has(file)) ((sizeOf(top, file) ?? 0) > largest ? large : small).push(file);

  const compared = async (env: Record<string, string>) => {
    const full = await compare(top, within, base.from, [], env);
    const spaced = hideSpace ? new Map([...(await compare(top, within, base.from, noSpace, env))].filter(([, one]) => one.binary || one.added !== 0 || one.removed !== 0)) : null;
    return { full, spaced, hits: text ? await having(top, within, base.from, text, env) : null };
  };
  const { full, spaced, hits } = small.length ? await withOwnIndex(top, async (env) => (await nameNew(top, env, small), compared(env))) : await compared({});

  for (const file of large) {
    const known = full.get(file);
    full.set(file, { path: file, from: null, how: known ? 'edit' : 'new', modes: [known?.modes[0] ?? '000000', '100644'], id: known?.id ?? '', added: null, removed: null, binary: false });
  }
  const conflicts = new Set(all.filter((change) => change.kind === 'conflict').map((change) => change.path));
  const inIndex = new Set(all.filter((change) => change.staged).map((change) => change.path));
  const files = [...full.values()].map((one): Listed => {
    const counted = one.binary || one.added === null ? null : (spaced?.get(one.path) ?? (spaced ? { added: 0, removed: 0 } : one));
    return {
      path: one.path,
      from: one.from,
      how: one.how,
      type: one.modes.includes('160000') ? 'submodule' : (one.how === 'delete' ? one.modes[0] : one.modes[1]) === '120000' ? 'link' : 'file',
      runs: one.modes[0] !== one.modes[1] && one.modes.every((mode) => mode.startsWith('100')) ? one.modes[1] === '100755' : null,
      added: counted && counted.added,
      removed: counted && counted.removed,
      binary: one.binary,
      conflict: conflicts.has(one.path),
      staged: inIndex.has(one.path) || (one.from !== null && inIndex.has(one.from)),
      onlySpace: spaced !== null && !spaced.has(one.path) && one.modes[0] === one.modes[1] && Boolean(one.added || one.removed),
      hit: hits?.has(one.path) ?? false,
      mark: markOf(top, one),
    };
  });
  for (const file of unknown.filter(isRepository)) {
    files.push({ path: file, from: null, how: 'new', type: 'repository', runs: null, added: null, removed: null, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: '' });
  }

  const old = files.filter((file) => file.how !== 'new').sort(byPath);
  const news = files.filter((file) => file.how === 'new');
  const known = new Set(files.map((file) => file.path));
  const missed = fresh.filter((file) => !known.has(file));
  const { taken, rest } = pick([...news.map((file) => file.path), ...missed], mostFiles - old.length);
  const listed = [...old.slice(0, mostFiles), ...news.filter((file) => taken.has(file.path))].sort(byPath);
  const total = files.length + missed.length;
  const isCounted = missed.length === 0 && files.every((file) => file.binary || file.type === 'repository' || file.added !== null);
  const sum = (side: 'added' | 'removed') => files.reduce((all, file) => all + (file[side] ?? 0), 0);
  return {
    head: place?.head ?? null,
    branch: place?.branch ?? null,
    busy: place?.busy ?? null,
    base,
    files: listed,
    total,
    lines: isCounted ? { added: sum('added'), removed: sum('removed') } : null,
    rest: rest.slice(0, 100),
  };
}

const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : 1);

/** Of new files as many whole folders as there is room for, the smallest first. */
function pick(files: string[], room: number): { taken: Set<string>; rest: { folder: string; files: number }[] } {
  const folders = Map.groupBy(files, (file) => path.dirname(file));
  const sorted = [...folders].sort(([a, one], [b, other]) => one.length - other.length || (a < b ? -1 : 1));
  const taken = new Set<string>();
  const full = sorted.findIndex(([, inside]) => {
    if (taken.size + inside.length > room) return true;
    for (const file of inside) taken.add(file);
    return false;
  });
  return { taken, rest: full < 0 ? [] : sorted.slice(full).map(([folder, inside]) => ({ folder, files: inside.length })) };
}

export type Compared = {
  path: string;
  from: string | null;
  how: Listed['how'];
  modes: [string, string];
  /** What it was, by Git's id. */
  id: string;
  added: number | null;
  removed: number | null;
  binary: boolean;
};

/** Which files are different, and by how many lines. `more`: what else to tell `git diff`, such as the other commit. */
export async function compare(top: string, within: string, from: string, more: string[], env: Record<string, string> = {}): Promise<Map<string, Compared>> {
  const only = within ? ['--', pathspec(within)] : [];
  const words = list(await git(top, [...plainDiff, '--raw', '--no-abbrev', '--numstat', '-z', from, ...more, ...only], { env: { ...env, ...exactNames }, time: minute }));
  // Against the folder, Git takes a file for deleted that it only may not look at.
  return comparedIn(words, (path) => more.length === 0 && isClosed(top, path));
}

/** What `git diff --raw --numstat -z` says. `isKept`: this one is there, although Git says that it was deleted. */
export function comparedIn(words: string[], isKept: (path: string) => boolean = () => false): Map<string, Compared> {
  const found = new Map<string, Compared>();
  let at = 0;
  // First all files with modes and ids, then all again with their numbers. A renamed one has two names each time.
  while (words[at]?.startsWith(':')) {
    const [was = '', is = '', id = '', , letter = ''] = words[at]!.slice(1).split(' ');
    const isTwo = /^[RC]/.test(letter);
    const path = words[at + (isTwo ? 2 : 1)]!;
    if (letter !== 'U' && !(letter === 'D' && isKept(path))) {
      const how = letter === 'A' ? 'new' : letter === 'D' ? 'delete' : isTwo ? 'move' : 'edit';
      found.set(path, { path, from: isTwo ? words[at + 1]! : null, how, modes: [was, is], id, added: 0, removed: 0, binary: false });
    }
    at += isTwo ? 3 : 2;
  }
  while (at < words.length) {
    const [added, removed, ...name] = words[at]!.split('\t');
    const isTwo = name.join('\t') === '';
    const file = found.get(isTwo ? words[at + 2]! : name.join('\t'));
    if (file) Object.assign(file, added === '-' ? { added: null, removed: null, binary: true } : { added: Number(added), removed: Number(removed) });
    at += isTwo ? 3 : 1;
  }
  return found;
}

async function having(top: string, within: string, from: string, text: string, env: Record<string, string>): Promise<Set<string>> {
  const plain = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const only = within ? ['--', pathspec(within)] : [];
  return new Set(list(await git(top, [...plainDiff, '--name-only', '-z', '--regexp-ignore-case', `-G${plain}`, from, ...only], { env: { ...env, ...exactNames }, time: minute })));
}

function isClosed(top: string, file: string): boolean {
  try {
    lstatSync(path.join(top, file));
    return false;
  } catch (error) {
    return !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code!);
  }
}

const sizeOf = (top: string, file: string): number | undefined => lstatSync(path.join(top, file), { throwIfNoEntry: false })?.size;

function markOf(top: string, file: Compared): string {
  // `throwIfNoEntry` still throws where a folder on the way has become a file.
  let found;
  try {
    found = lstatSync(path.join(top, file.path));
  } catch {
    found = null;
  }
  const state = found && [found.mode, found.size, found.isDirectory() ? 0 : found.mtimeMs];
  return createHash('sha256').update(JSON.stringify([file.id, file.from, state])).digest('hex').slice(0, 16);
}

/** One reading at a time for each `key`; who asks while one runs shares one more that begins after it. */
export function oneAtATime() {
  const running = new Map<string, Promise<unknown>>();
  const waiting = new Map<string, Map<string, Promise<unknown>>>();
  /** `what`: only those who ask for the same share an answer. */
  return async function ask<T>(key: string, what: string, read: () => Promise<T>): Promise<T> {
    const line = waiting.get(key) ?? new Map<string, Promise<unknown>>();
    waiting.set(key, line);
    const shared = line.get(what);
    if (shared) return shared as Promise<T>;
    const mine = (async () => {
      const before = running.get(key);
      const { promise, resolve } = Promise.withResolvers<void>();
      running.set(key, promise);
      await before;
      line.delete(what);
      try {
        return await read();
      } finally {
        resolve();
        if (running.get(key) === promise) {
          running.delete(key);
          waiting.delete(key);
        }
      }
    })();
    line.set(what, mine);
    return mine;
  };
}
