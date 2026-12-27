import { constants, existsSync, globSync, realpathSync, rmSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';

import { changes, count, spotOf } from '../git/look.ts';
import { git, inTurn, line, repositoryOf } from '../git/run.ts';
import { stateOf } from '../git/states.ts';
import { lastStepIn, makeWorktree, untilAlone, worktrees } from '../git/worktree.ts';
import type { Made } from '../store/helpers.ts';

/** `at`: where in it the chat works, because a project may be a part of its repository. `missing`: what of the maker's files is not in it. */
export interface NewFolder extends Made {
  folder: string;
  at: string;
  branch: string | null;
  cutFrom: string | null;
  missing: string[];
}
interface Place {
  /** The folder of the parent's chat. */
  from: string;
  home: string;
  name: string;
}

/** A helper's own folder is ours to clear away, whatever the project calls its branches: it is found by this name. */
const branches = 'goal/{name}';

/** A worktree at the commit the parent's folder is at. */
export async function makeOwn({ from, home, name }: Place): Promise<NewFolder> {
  const { folder, branch, base, from: cutFrom } = await makeWorktree({ project: from, home, title: name, name, base: null, branches });
  const { within } = (await spotOf(from))!;
  return { name, folder, base, tree: null, at: path.join(folder, within), branch, cutFrom, missing: [] };
}

/**
 * The maker's files as they are now, for one who looks for faults: they may do there what they like, the maker's own folder is not touched. In
 * Git it is a worktree in which the open changes are open again.
 */
export async function makeCopy(place: Place): Promise<NewFolder> {
  const { from, home, name } = place;
  const spot = await spotOf(from);
  const state = spot && (await stateOf({ top: spot.top, within: '' }));
  if (!state?.head) {
    // shortcut: without Git, or a first commit, all of the folder is copied. Where the disk cannot share the blocks of two files that takes long for a large one.
    const real = realpathSync(from);
    const folder = path.join(realpathSync(home), 'worktrees', `${path.basename(real)}-${name}`);
    await mkdir(path.dirname(folder), { recursive: true, mode: 0o700 });
    await cp(real, folder, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true });
    return { name, folder, base: null, tree: null, at: folder, branch: null, cutFrom: null, missing: [] };
  }
  const { tree, head, left } = state;
  const { folder, branch, from: cutFrom } = await makeWorktree({ project: from, home, title: name, name, base: head, branches });
  await inTurn(folder, async (write) => {
    await write(folder, ['read-tree', '-m', '-u', head, tree]);
    await write(folder, ['reset', '-q']);
  });
  return { name, folder, base: head, tree, at: path.join(folder, spot!.within), branch, cutFrom, missing: left.map((one) => one.path) };
}

/** Takes away all that was made under this name, also what a core that was killed has left half done. Nobody works in it any more. */
export async function throwAway({ from, home, name }: Place): Promise<void> {
  const spot = existsSync(from) ? await spotOf(from) : null;
  // Its Git may still be at it.
  if (spot) await untilAlone(await repositoryOf(spot.top));
  const below = path.join(home, 'worktrees');
  const folders = existsSync(below) ? globSync(`*-${name}`, { cwd: below }).map((one) => path.join(realpathSync(below), one)) : [];
  // Nothing in it is worth keeping it for.
  for (const folder of folders) await lastStepIn(folder).catch((error) => console.error(`The last command in ${folder} failed:`, error));
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  if (!spot) return;
  await inTurn(spot.top, async (write) => {
    // Twice forced: Git locks one while it makes it.
    for (const one of await worktrees(spot.top)) if (one.folder.endsWith(`-${name}`)) await write(spot.top, ['worktree', 'remove', '--force', '--force', one.folder]);
    await write(spot.top, ['update-ref', '-d', `refs/heads/goal/${name}`]);
  });
}

/** What stands in a helper's own folder, each part only where Git can tell it. */
export interface Left {
  commits: number | null;
  open: string[] | null;
  /** The summary of `git diff` since it began, without files Git does not know yet. */
  summary: string | null;
}

const time = 15_000;
const mostLines = 20;
const mostSigns = 1800;

export async function leftIn({ folder, base }: Pick<Made, 'folder' | 'base'>): Promise<Left> {
  if (!folder || !base || !existsSync(folder)) return { commits: null, open: null, summary: null };
  const orNull = <T>(asked: Promise<T>) => asked.catch(() => null);
  const [commits, open, summary] = await Promise.all([
    orNull(count(folder, `${base}..HEAD`)),
    orNull(changes(folder, { time }).then((all) => all.map((one) => one.path))),
    orNull(git(folder, ['diff', '--stat=100', base, '--'], { time }).then((answer) => cutSummary(line(answer)))),
  ]);
  return { commits, open, summary };
}

/** The line with the sum is the last one, and always stays. */
export function cutSummary(text: string): string {
  const lines = text.split('\n');
  const sum = lines.pop()!;
  const kept: string[] = [];
  let signs = sum.length;
  const room = mostLines - (lines.length < mostLines ? 1 : 2);
  for (const one of lines) {
    if (kept.length >= room || signs + one.length + 1 > mostSigns) break;
    kept.push(one);
    signs += one.length + 1;
  }
  return [...kept, ...(kept.length < lines.length ? [` … ${lines.length - kept.length} more`] : []), sum].join('\n');
}
