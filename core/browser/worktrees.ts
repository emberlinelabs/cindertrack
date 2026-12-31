import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { realOf } from '../files/grounds.ts';
import { within } from '../files/places.ts';

/** Marks of Git hold one path. */
const longestMark = 8_192;

/** Where the path in a file of Git really leads. Null for all that is no such file: a pipe, for one, would hold up the core. */
function namedIn(file: string, before = ''): string | null {
  try {
    const there = lstatSync(file);
    if (!there.isFile() || there.size > longestMark) return null;
    const text = readFileSync(file, 'utf8');
    return text.startsWith(before) ? realpathSync.native(path.resolve(path.dirname(file), text.slice(before.length).replace(/[\r\n]+$/, ''))) : null;
  } catch {
    // Such as the mark of a worktree that is gone.
    return null;
  }
}

/** The names of the worktrees Git keeps for this repository. None where `.git` is a file: such a project is itself a worktree or a submodule, and the others there are not its own. */
function entriesOf(top: string): string[] {
  try {
    return readdirSync(path.join(top, '.git/worktrees')).map((name) => path.join(top, '.git/worktrees', name));
  } catch {
    return [];
  }
}

function topOf(folder: string): string | null {
  try {
    for (let top = folder; ; top = path.dirname(top)) {
      if (lstatSync(path.join(top, '.git'), { throwIfNoEntry: false })) return top;
      if (path.dirname(top) === top) return null;
    }
  } catch {
    // A folder above that nobody may look into: then there are no worktrees.
    return null;
  }
}

/**
 * Where a project stands in the worktrees of its repository. `others`: folders of other projects, whose programs are not its own.
 * Git is not asked: it believes whatever an agent wrote into `.git`. Here the folder has to name the repository too, which takes somebody who can write there.
 */
export function worktreesOf(project: string, { home, others, mayOpen = () => true }: { home: string; others: string[]; mayOpen?(place: string): boolean }): string[] {
  const real = realOf(project);
  const top = topOf(real);
  if (top === null) return [];
  const found = entriesOf(top).flatMap((entry) => {
    const mark = namedIn(path.join(entry, 'gitdir'));
    // `entry` has no link in it when both are the same, so it is not one of another repository.
    if (mark === null || path.basename(mark) !== '.git' || namedIn(mark, 'gitdir: ') !== entry) return [];
    const place = path.join(path.dirname(mark), path.relative(top, real));
    return realOf(place) === place ? [place] : [];
  });
  if (found.length === 0) return [];
  const [tooMuch, theirs] = [[homedir(), home, tmpdir(), '/tmp', real], [...new Set(others)]].map((folders) => folders.map(realOf)) as [string[], string[]];
  return found.filter((place) =>
    !tooMuch.some((one) => within(place, one) !== null)
    && !theirs.some((one) => within(place, one) !== null || within(one, place) !== null)
    && mayOpen(place));
}
