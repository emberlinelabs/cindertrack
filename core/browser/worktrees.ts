import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { within } from '../files/places.ts';

/** Marks of Git hold one path. */
const longestMark = 8_192;

/** Where the path in a file of Git really leads. Null for all that is no such file. */
async function namedIn(file: string, before = ''): Promise<string | null> {
  try {
    // Windows knows neither flag. Without waiting: an agent may have put a pipe there, which would hold us up for ever.
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const there = await handle.stat();
      if (!there.isFile() || there.size > longestMark) return null;
      const text = await handle.readFile('utf8');
      return text.startsWith(before) ? await realpath(path.resolve(path.dirname(file), text.slice(before.length).replace(/[\r\n]+$/, ''))) : null;
    } finally {
      await handle.close();
    }
  } catch {
    // Such as the mark of a worktree that is gone.
    return null;
  }
}

/** The names of the worktrees Git keeps for this repository. None where `.git` is a file: such a project is itself a worktree or a submodule, and the others there are not its own. */
async function entriesOf(top: string): Promise<string[]> {
  const list = path.join(top, '.git/worktrees');
  return (await readdir(list).catch(() => [])).map((name) => path.join(list, name));
}

async function topOf(folder: string): Promise<string | null> {
  for (let top = folder; ; top = path.dirname(top)) {
    if (await lstat(path.join(top, '.git')).catch(() => null)) return top;
    if (path.dirname(top) === top) return null;
  }
}

/** As `realOf` of `core/files/grounds.ts`, but the core does not stand still meanwhile: a folder of another project may lie on a drive that no longer answers. */
async function realOfAny(place: string): Promise<string> {
  const parent = path.dirname(place);
  return realpath(place).catch(async () => (parent === place ? place : path.join(await realOfAny(parent), path.basename(place))));
}

/**
 * Where a project stands in the worktrees of its repository. What comes back is where they really are: whoever follows links in it once more
 * may be led elsewhere by an agent that has put one there since. `others`: folders of other projects, whose programs are not its own.
 * Git is not asked: it believes whatever an agent wrote into `.git`. Here the folder has to name the repository too, which takes somebody who can write there.
 */
export async function worktreesOf(project: string, { home, others, mayOpen = () => true }: { home: string; others: string[]; mayOpen?(place: string): boolean }): Promise<string[]> {
  const real = await realpath(project).catch(() => null);
  const top = real && (await topOf(real));
  if (!real || !top) return [];
  const found: string[] = [];
  for (const entry of await entriesOf(top)) {
    const mark = await namedIn(path.join(entry, 'gitdir'));
    // `entry` has no link in it when both are the same, so it is not one of another repository.
    if (mark === null || path.basename(mark) !== '.git' || (await namedIn(mark, 'gitdir: ')) !== entry) continue;
    const place = path.join(path.dirname(mark), path.relative(top, real));
    if ((await realpath(place).catch(() => null)) === place) found.push(place);
  }
  if (found.length === 0) return [];
  const tooMuch: string[] = [];
  for (const one of [homedir(), home, tmpdir(), '/tmp', real]) tooMuch.push(await realOfAny(one));
  const theirs: string[] = [];
  // One after the other: a drive that does not answer then holds one thread of Node, not all four.
  for (const one of new Set(others)) theirs.push(await realOfAny(one));
  return found.filter((place) =>
    path.dirname(place) !== place
    && !tooMuch.some((one) => within(place, one) !== null)
    && !theirs.some((one) => within(place, one) !== null || within(one, place) !== null)
    && mayOpen(place));
}
