import { createHash } from 'node:crypto';

import type { Goal } from '../../protocol/goals.ts';
import { groundOf } from '../git/landed.ts';
import { commitOf, contains, look } from '../git/look.ts';
import { type Server, serverOf, trackingRef } from '../git/push.ts';
import { inTurn, line, git } from '../git/run.ts';
import { redone, takesBack, type Work } from '../git/take-back.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { Landed } from './land.ts';
import { broughtBy } from './landed.ts';
import { topOf } from './tree.ts';

const nameOf = ({ remote, branch }: Server): string => `${remote}/${branch}`;

/** What a goal has landed, and where it would be taken back. */
export interface Taken {
  /** The top of the project's checkout, and what all its worktrees share. */
  top: string;
  repository: string;
  into: string;
  server: Server | null;
  /** The branch on a server that has the work and is not told, such as `origin/main`. */
  keeps: string | null;
  work: Work;
  commits: number;
  says: NonNullable<Goal['takesBack']>;
}

/** What taking back the last landing of a goal would do; null: it has not landed here, is taken back already, or is not in the branch any more. */
export async function takenOf(store: Store, goal: GoalRow): Promise<Taken | null> {
  const what = store.settings.get(goal.id, 'landed') as Landed | null;
  if (goal.state !== 'done' || !what || what.back || what.how === 'pull-request') return null;
  const its = await whereOf(store, goal);
  const does = its && (await takesBack(its.top, its));
  if (!does) return null;
  const { into, server, keeps, work } = its;
  const says = { ...does, into, server: server && nameOf(server), ...(keeps && { keeps }) };
  return { ...its, says: { ...says, seen: createHash('sha256').update(JSON.stringify([work.commit, says])).digest('hex') } };
}

/** The same without asking whether it can be; also of one that was taken back. */
export async function whereOf(store: Store, goal: GoalRow): Promise<Omit<Taken, 'says'> | null> {
  const what = store.settings.get(goal.id, 'landed') as Landed | null;
  const round = broughtBy(store, goal).find((one) => one.round === goal.round);
  if (!what || !round) return null;
  // A commit on a branch of the goal's own has gone nowhere yet.
  const into = what.into ?? (round.folder === null ? what.branch : null);
  const top = await topOf(store.projects.list().find(({ id }) => id === goal.projectId)!.path);
  const place = top === null ? null : await look(top);
  if (!into || !place) return null;
  // What was pushed is undone where it went, whatever the project is set to by now. Where nobody can tell which server that is, it is left alone.
  const there = await serverOf(top!, into).catch(() => null);
  const name = there && nameOf(there);
  const tip = there && what.server === null ? await commitOf(top!, trackingRef(there)) : null;
  const keeps = what.server === name ? null : (what.server ?? (tip && (await contains(top!, tip, round.commit)) ? name : null));
  return {
    top: top!, repository: place.repository, into, server: what.server === name ? there : null, keeps, commits: what.commits,
    // In the project's folder the person may have committed in between.
    work: { commit: round.commit, ground: await groundOf(top!, round.base, round.commit), files: round.folder === null ? round.by[0]!.files : null },
  };
}

/** The commit a new round begins at, and the tree with the old change once more in it. Throws where what came later clashes with it. */
export async function onceMore({ top, into, work }: Pick<Taken, 'top' | 'into' | 'work'>): Promise<{ base: string; tree: string }> {
  const base = line(await git(top, ['rev-parse', `refs/heads/${into}`]));
  return { base, tree: await redone(top, base, work, into) };
}

/** Writes the files of `tree` into a worktree that was just made, as changes nobody has committed. */
export const layIn = (folder: string, tree: string): Promise<void> => inTurn(folder, async (write) => {
  await write(folder, ['read-tree', '-m', '-u', 'HEAD', tree]);
  await write(folder, ['reset', '-q']);
});
