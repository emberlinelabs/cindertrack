import type { Goal } from '../../protocol/goals.ts';
import { nameIn } from '../git/whose.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { Landed } from './land.ts';
import { workSince } from './sight.ts';

/** What one round of a goal brought. Kept for good, so that it can be looked at when its folder and its branch are gone. */
export interface Brought {
  round: number;
  /** The commit the round began at, and the one that landed. Merges in between brought the work of others (`groundOf`). */
  base: string | null;
  commit: string;
  at: number;
  /** The folder of its own it was made in, null: that of the project. */
  folder: string | null;
  /** The files, from the top of the checkout, by the chats that had a hand in them. */
  by: { chatId: string; files: string[] }[];
  /** It landed without a press; it was taken back. */
  alone?: true;
  back?: true;
}

/** The rounds of a goal that landed something, the oldest first. */
export function broughtBy(store: Store, goal: GoalRow): Brought[] {
  const all = store.settings.get(goal.id, 'brought') as Brought[] | null;
  if (all) return all;
  // Landed with an older core.
  const landed = store.settings.get(goal.id, 'landed') as Landed | null;
  if (goal.state !== 'done' || !landed?.commits) return [];
  const files = ((store.settings.get(goal.id, 'files') ?? []) as Goal['files']).map(({ path }) => path);
  return [{ round: goal.round, base: goal.base, commit: landed.commit, at: goal.endedAt!, folder: goal.branch === null ? null : goal.folder, by: [{ chatId: goal.leadChatId, files }] }];
}

/** Of all goals of a project. */
export const broughtIn = (store: Store) => (projectId: string): Brought[] =>
  store.goals.list().filter((goal) => goal.projectId === projectId).flatMap((goal) => broughtBy(store, goal));

/** Who of a goal's chats had a hand in which of these files: the one that leads it in all, the others in what they were seen to write below `top`. */
export function handsIn(store: Store, goal: GoalRow, top: string, files: string[]): Brought['by'] {
  const family = new Set(store.chats.family(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId)));
  const wrote = Map.groupBy(store.deedsSince(workSince(store, goal)).filter(({ chatId }) => family.has(chatId) && chatId !== goal.leadChatId), ({ chatId }) => chatId);
  const others = [...wrote].map(([chatId, deeds]) => {
    const names = new Set(deeds.map((deed) => nameIn(top, deed.path)));
    return { chatId, files: files.filter((file) => names.has(file)) };
  });
  return [{ chatId: goal.leadChatId, files }, ...others.filter((one) => one.files.length > 0)];
}

/** The line of a chat that says that this round is over carries its goal: there the person can go on with it. Undefined: there is such a line already. */
export function endLine(store: Pick<Store, 'rowsOf'>, chatId: string, goalId: string, round: number): string | undefined {
  const id = `goal:${goalId}:${round}`;
  return store.rowsOf(chatId, [id]).length > 0 ? undefined : id;
}
