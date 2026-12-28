import type { Goal } from '../../protocol/goals.ts';
import { changes, commitOf, contains } from '../git/look.ts';
import { git, line } from '../git/run.ts';
import { nameIn } from '../git/whose.ts';
import { worktrees } from '../git/worktree.ts';
import type { Store } from '../store/open.ts';
import type { GoalNow } from './book.ts';
import { workSince } from './sight.ts';
import { branchOf, topOf } from './tree.ts';

/** Work of a goal in one checkout that others do not have yet. */
export interface Out {
  /** Null: the checkout is on none. */
  branch: string | null;
  folder: string;
  /** Changed, and in no commit. */
  files: string[];
  /** The branch its commits are not in, `origin/main` where the project pushes; null: they are. */
  lacks: string | null;
}

/**
 * The goal's work that is in no shared branch yet, by checkout; empty: all of it is merged. `left`: what differs in its own folder
 * (`filesChanged`). A worktree that is gone is not looked for.
 * shortcut: a pull request that was squashed looks as if it were not merged, and the person presses; ask GitHub once that is met often.
 */
export async function stillOut(store: Store, goal: GoalNow, left: Goal['files']): Promise<Out[]> {
  const top = await topOf(goal.folder);
  if (top === null) return [];
  const trees = (await worktrees(top)).toSorted((a, b) => b.folder.length - a.folder.length);
  const family = new Set(store.chats.family(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId)));
  // The innermost: one made by hand often lies within the main checkout.
  const homes = store.deedsSince(workSince(store, goal)).flatMap(({ chatId, path }) => (family.has(chatId) ? (trees.find(({ folder }) => nameIn(folder, path) !== null)?.folder ?? []) : []));
  const into = goal.land.into ?? goal.cutFrom ?? (await branchOf(top));
  const server = into && (await commitOf(top, `${into}@{upstream}`));
  const there = server && line(await git(top, ['rev-parse', '--abbrev-ref', `${into}@{upstream}`]));
  const pushes = goal.land.how === 'merge-push' || goal.land.how === 'pull-request';
  const tips = [server, !(pushes && server) && into && (await commitOf(top, `refs/heads/${into}`))].filter((tip) => typeof tip === 'string');
  const mine = new Set(left.map(({ path }) => path));

  const out: Out[] = [];
  for (const { folder, branch, head } of trees) {
    // In its own folder there may be commits of the person that wait for a push.
    if (folder === top ? left.length === 0 : !homes.includes(folder)) continue;
    const files = (await changes(folder).catch(() => [])).map(({ path }) => path).filter((path) => folder !== top || goal.branch !== null || mine.has(path));
    const isIn = !head || (await Promise.all(tips.map((tip) => contains(top, tip, head)))).includes(true);
    if (files.length > 0 || !isIn) out.push({ branch, folder, files, lacks: isIn ? null : (pushes && there) || into });
  }
  return out;
}
