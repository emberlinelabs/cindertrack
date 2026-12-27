import type { Blamed } from '../../protocol/git.ts';
import { createReadStream, lstatSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { type FileDiff, hunkReader, lineReader, most } from './hunks.ts';
import { exactNames, nameNew, pathspec, withOwnIndex } from './own-index.ts';
import { git, line, list, minute } from './run.ts';

/** Two commits or trees; `to` null is the folder as it is on disk. */
export type Between = { from: string; to: string | null };

export const quick = 15_000;

/** The person's settings may change how a difference looks; this one is read by a program. */
export const plainDiff = [
  'diff', '-M', '-U3', '--inter-hunk-context=0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-relative',
  '--submodule=short', '--ignore-submodules=none', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null',
];
export const noSpace = ['--ignore-all-space', '--ignore-blank-lines'];

/** What Git compares the first commit with. */
export const emptyTree = async (folder: string): Promise<string> => line(await git(folder, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }));

/** The difference of one file, two when it became another kind of thing, such as a link. `from`: its old name, as the list has it. */
export async function readDiff(top: string, file: { path: string; from?: string | null }, between: Between, hideSpace = false): Promise<FileDiff[]> {
  const compare = async (env: Record<string, string>) => {
    const reader = hunkReader();
    const paths = [file.path, ...(file.from ? [file.from] : [])].map(pathspec);
    const args = [...plainDiff, ...(hideSpace ? noSpace : []), between.from, ...(between.to ? [between.to] : []), '--', ...paths];
    await git(top, args, { env: { ...env, ...exactNames }, each: reader.read, time: minute });
    return reader.end();
  };
  if (between.to !== null) return compare({});
  const isKnown = list(await git(top, ['ls-files', '-z', '--', pathspec(file.path)], { env: exactNames })).length > 0;
  if (isKnown || !onDisk(top, file.path)) return compare({});
  return withOwnIndex(top, async (env) => {
    await nameNew(top, env, [file.path]);
    return compare(env);
  });
}

/** The full path of a file or link that lies in the folder itself, not behind a link; null when there is none. */
export function onDisk(top: string, file: string): string | null {
  const full = path.join(top, file);
  const found = isName(file) && lstatSync(full, { throwIfNoEntry: false });
  if (!found || found.isDirectory()) return null;
  const folders = file.split('/').slice(0, -1);
  return folders.some((_, at) => lstatSync(path.join(top, ...folders.slice(0, at + 1))).isSymbolicLink()) ? null : full;
}

/** A path as Git writes it: below the folder, without detours. */
export const isName = (file: string): boolean => !path.isAbsolute(file) && !file.includes('\0') && file.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** Lines of the new side, for the stretches a difference leaves out. The first line is 1. */
export async function readLines(top: string, file: string, at: string | null, from: number, to: number): Promise<string[]> {
  const found: string[] = [];
  let number = 0;
  const reader = lineReader(most.line * 4, (bytes) => {
    if (++number >= from && number <= to) found.push(String(bytes).slice(0, most.line));
  });
  if (at !== null) await git(top, ['cat-file', 'blob', '--end-of-options', `${at}:${file}`], { env: exactNames, each: reader.read, time: minute });
  else {
    const full = onDisk(top, file);
    if (!full || !lstatSync(full).isFile()) return [];
    for await (const piece of createReadStream(full)) {
      reader.read(piece);
      if (number >= to) return found;
    }
  }
  reader.end();
  return found;
}

const largestCounted = 10 * 1024 * 1024;

/** How many lines the new side has, so that what is hidden below the last change can be named; null when that would take long. */
export async function countLines(top: string, file: string, at: string | null): Promise<number | null> {
  let count = 0;
  let last = 10;
  const read = (piece: Buffer) => {
    for (let place = piece.indexOf(10); place >= 0; place = piece.indexOf(10, place + 1)) count++;
    last = piece.at(-1) ?? last;
  };
  if (at !== null) await git(top, ['cat-file', 'blob', '--end-of-options', `${at}:${file}`], { env: exactNames, each: read, time: minute });
  else {
    const full = onDisk(top, file);
    const stats = full && lstatSync(full);
    if (!stats || !stats.isFile() || stats.size > largestCounted) return null;
    for await (const piece of createReadStream(full)) read(piece as Buffer);
  }
  return last === 10 ? count : count + 1;
}

const pictures: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
};
const largestPicture = 20 * 1024 * 1024;

export type Picture = { state: 'here'; type: string; bytes: Buffer } | { state: 'too-large'; size: number } | { state: 'none' };

/** One side of a changed picture. SVG is text and has a difference like any other. */
export async function readPicture(top: string, file: string, at: string | null): Promise<Picture> {
  const type = pictures[path.extname(file).toLowerCase()];
  if (!type) return { state: 'none' };
  if (at === null) {
    const full = onDisk(top, file);
    if (!full || !lstatSync(full).isFile()) return { state: 'none' };
    const { size } = lstatSync(full);
    return size > largestPicture ? { state: 'too-large', size } : { state: 'here', type, bytes: await readFile(full) };
  }
  const name = `${at}:${file}`;
  const asked = await git(top, ['cat-file', '-s', '--end-of-options', name], { env: exactNames, ok: [0, 128] });
  if (asked.code) return { state: 'none' };
  const size = Number(line(asked));
  return size > largestPicture ? { state: 'too-large', size } : { state: 'here', type, bytes: (await git(top, ['cat-file', 'blob', '--end-of-options', name], { env: exactNames })).out };
}

/** Who wrote each line of a tracked file as it is on disk. */
export async function whoWrote(top: string, file: string): Promise<Blamed> {
  const { out } = await git(top, ['blame', '--incremental', '--', file], { env: exactNames, size: 4 * 1024 * 1024, time: minute });
  const written: Blamed = { runs: [], commits: {} };
  let commit = '';
  for (const text of String(out).split('\n')) {
    const run = /^([0-9a-f]{40,64}) \d+ (\d+) (\d+)$/.exec(text);
    if (run) {
      commit = run[1]!;
      written.runs.push({ line: Number(run[2]), count: Number(run[3]), commit });
      written.commits[commit] ??= { author: '', at: 0, subject: '' };
      continue;
    }
    const about = written.commits[commit];
    if (!about) continue;
    const [, word, value = ''] = /^(\S+) ?(.*)$/.exec(text) ?? [];
    if (word === 'author') about.author = value;
    else if (word === 'author-time') about.at = Number(value) * 1000;
    else if (word === 'summary') about.subject = value;
  }
  written.runs.sort((a, b) => a.line - b.line);
  return written;
}
