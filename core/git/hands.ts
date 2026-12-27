import { lstatSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Blamed, Writer, Written } from '../../protocol/git.ts';
import type { Edit } from '../store/deeds.ts';
import { Refusal } from '../refusal.ts';
import { onDisk, whoWrote } from './diff.ts';
import { git, list, RunError } from './run.ts';
import { nameIn } from './whose.ts';
import { worktrees } from './worktree.ts';

const nobody = '0'.repeat(40);
const largest = 4 * 1024 * 1024;

/** Who wrote each line of a file as it is on disk: the agent whose edit is found in it, else the commit Git names. */
export async function writersOf(top: string, file: string, edits: Edit[]): Promise<Written> {
  const full = onDisk(top, file);
  const stats = full ? lstatSync(full) : null;
  if (!stats?.isFile()) throw new Refusal(404, 'not-found', `${file} is not there (any more).`);
  if (stats.size > largest) throw new Refusal(413, 'too-large', `${file} is over ${largest / 1024 / 1024} MB.`);
  const text = await readFile(full!, 'utf8');
  const trees = await worktrees(top);
  // Work of a worktree comes here with its branch, and is the same file by its name in Git.
  const own = edits.filter((edit) => trees.some((tree) => nameIn(tree.folder, path.resolve(edit.folder, edit.path)) === file));
  const found = linesOf(text, own.map((edit) => edit.diff));
  const { runs, commits } = await blame(top, file, found.length);

  const writers: Writer[] = [];
  const places = new Map<number, number>();
  const placeOf = (edit: number): number => {
    if (!places.has(edit)) {
      const { chatId, title, adapter, model, helper, at } = own[edit]!;
      places.set(edit, writers.push({ chatId, title, adapter, model, helper, at }) - 1);
    }
    return places.get(edit)!;
  };
  const split: Written['runs'] = [];
  for (const { line, count, commit } of runs) {
    for (let at = line; at < line + count; at++) {
      const edit = found[at - 1] ?? null;
      // A commit made before the edit had the line already, so this edit is not where it came from.
      const isTheirs = edit !== null && (/^0+$/.test(commit) || own[edit]!.at <= commits[commit]!.at + 1000);
      const writer = isTheirs ? placeOf(edit) : undefined;
      const last = split.at(-1);
      if (last && last.commit === commit && last.writer === writer && last.line + last.count === at) last.count++;
      else split.push({ line: at, count: 1, commit, ...(writer !== undefined && { writer }) });
    }
  }
  return { runs: split, commits, writers };
}

/** A file Git does not know yet is not committed as a whole. */
async function blame(top: string, file: string, lines: number): Promise<Blamed> {
  try {
    return await whoWrote(top, file);
  } catch (error) {
    const isKnown = !(error instanceof RunError) || list(await git(top, ['ls-tree', '-z', '--name-only', 'HEAD', '--', file], { ok: [0, 128] })).length > 0;
    if (isKnown) throw error;
    return { runs: lines > 0 ? [{ line: 1, count: lines, commit: nobody }] : [], commits: { [nobody]: { author: '', at: 0, subject: '' } } };
  }
}

/** A line that is only a bracket or a blank could be anybody's. */
const tells = (line: string): boolean => /[\p{L}\p{N}]{2}/u.test(line);

/** What an edit put in, in pieces of lines that follow each other. */
function piecesIn(diff: string): string[][] {
  const pieces: string[][] = [[]];
  for (const line of diff.split('\n')) {
    if (line.startsWith('+')) pieces.at(-1)!.push(line.slice(1).replace(/\r$/, ''));
    else if (!line.startsWith('\\')) pieces.push([]);
  }
  return pieces.filter((piece) => piece.some(tells));
}

/**
 * For each line of a text which of these edits, the newest first, wrote it. Only what is certain: a piece that was put in stands there as a whole and
 * once, or a line of it does. Null for all else, which is for Git to tell.
 */
export function linesOf(text: string, diffs: string[]): (number | null)[] {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
  if (lines.at(-1) === '') lines.pop();
  const places = new Map<string, number[]>();
  lines.forEach((line, at) => (places.get(line)?.push(at) ?? places.set(line, [at])));
  const found: (number | null)[] = lines.map(() => null);
  const spotOf = (piece: string[]): number | null => {
    // Looked for by the line in it that is the rarest.
    let rarest = 0;
    piece.forEach((line, at) => { if ((places.get(line)?.length ?? 0) < (places.get(piece[rarest]!)?.length ?? 0)) rarest = at; });
    const spots = (places.get(piece[rarest]!) ?? []).map((at) => at - rarest).filter((from) => from >= 0 && piece.every((line, at) => lines[from + at] === line));
    return spots.length === 1 ? spots[0]! : null;
  };
  diffs.forEach((diff, edit) => {
    for (const piece of piecesIn(diff)) {
      const whole = spotOf(piece);
      const parts = whole !== null ? [[whole, piece] as const] : piece.filter(tells).flatMap((line) => { const at = spotOf([line]); return at === null ? [] : [[at, [line]] as const]; });
      for (const [from, part] of parts) part.forEach((_, at) => (found[from + at] ??= edit));
    }
  });
  return found;
}
