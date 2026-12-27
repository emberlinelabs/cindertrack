import type { Goal } from '../../protocol/goals.ts';
import { groundOf } from '../git/landed.ts';
import { changes, spelling } from '../git/look.ts';
import { git, list } from '../git/run.ts';
import { doersOf, nameIn } from '../git/whose.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { GoalNow } from './book.ts';
import { filesIn, headOf, look, marksOf, topOf } from './tree.ts';

type File = Goal['files'][number] & { /** Stands for its content. */ id: string };
export type Apart = File & {
  /** Names of other chats that were seen to change it. */
  by: string[];
  /** The goal had a hand in it too. */
  mine: boolean;
  /** It was changed and not committed when the goal began. */
  before: boolean;
  /** It stands in a commit that is on no server yet, so a push takes it along. */
  committed: boolean;
};

/** The files of a goal as they are now. */
export interface Sight {
  tree: string;
  /** What they are held against: where the goal began, and in a worktree of its own what was merged into it since. */
  ground: string | null;
  hasMoved: boolean;
  /** What only the goal had a hand in; all there is in a worktree of its own. */
  own: File[];
  /** In the person's own checkout: what is not the goal's alone, or nobody knows whose. */
  apart: Apart[];
  /** What its agents wrote and Git may ignore, from the top of the checkout. */
  written: string[];
  /** What differs too and has nothing to do with the goal: as it was before it, or from the server. */
  passed: string[];
  /** Those of them that were being changed before it began and are the same since. */
  stayed: string[];
  /** Without Git nobody can name the files. */
  isBlind: boolean;
}

/** What the files were when they were last proven, for what may have changed since. */
interface Proven {
  ids: Record<string, string>;
  own: string[];
  unseen: string[];
}

/** From when on what its chats do is work on the goal: the turn in which it was opened began before it. */
export const workSince = (store: Store, goal: GoalRow): number => (store.settings.get(goal.id, 'since') as number | null) ?? goal.roundAt ?? goal.createdAt;

/** Whose is what differs from where the goal began: by the acts of its chats and of all others since then. */
export async function sightOf(store: Store, goal: GoalNow): Promise<Sight> {
  const ground = await groundOfGoal(goal);
  const hasMoved = ground !== goal.base;
  const { tree, files } = await look(goal.folder, ground);
  const top = files && (await topOf(goal.folder));
  if (!files || top === null) return { tree, ground, hasMoved, own: [], apart: [], written: [], passed: [], stayed: [], isBlind: true };
  const family = new Set(store.chats.family(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId)));
  const deeds = store.deedsSince(workSince(store, goal));
  const written = [...new Set(deeds.flatMap(({ chatId, path }) => (family.has(chatId) ? (nameIn(top, path) ?? []) : [])))];
  if (goal.branch !== null) return { tree, ground, hasMoved, own: files, apart: [], written, passed: [], stayed: [], isBlind: false };

  const before = (store.settings.get(goal.id, 'before') ?? {}) as Record<string, string>;
  const [marks, doers, spell, changed, committedHere] = await Promise.all([
    marksOf(goal.folder, Object.keys(before)), doersOf(top, deeds), spelling(top), changes(top), inCommits(top, goal.base),
  ]);
  const open = new Set(changed.map(({ path }) => spell(path)));
  const unpushed = new Set(committedHere.map(spell));
  const titleOf = (chatId: string) => store.chats.get(chatId)!.title;
  const sight: Sight = { tree, ground, hasMoved, own: [], apart: [], written, passed: [], stayed: [], isBlind: false };
  for (const file of files) {
    const known = before[file.path];
    if (known !== undefined && known === marks[file.path]) {
      sight.passed.push(file.path);
      sight.stayed.push(file.path);
      continue;
    }
    const by = doers(file.path) ?? [];
    const mine = by.some(({ chatId }) => family.has(chatId));
    const others = [...new Set(by.filter(({ chatId }) => !family.has(chatId)).map(({ chatId }) => chatId))].map(titleOf);
    const committed = !open.has(spell(file.path));
    if (mine && (committed || (others.length === 0 && known === undefined))) sight.own.push(file);
    // What came from the server is nobody's question.
    else if (!committed || unpushed.has(spell(file.path))) sight.apart.push({ ...file, by: others, mine, before: known !== undefined, committed });
    else sight.passed.push(file.path);
  }
  return sight;
}

/** In the project's folder the files are told apart by who wrote them; in a worktree of its own by what a merge brought. */
export async function groundOfGoal({ folder, branch, base }: Pick<GoalNow, 'folder' | 'branch' | 'base'>): Promise<string | null> {
  const head = branch === null || base === null ? null : await headOf(folder);
  return head === null ? base : groundOf(folder, base, head).catch(() => base);
}

/** The files of commits since `base` that no server has. */
async function inCommits(top: string, base: string | null): Promise<string[]> {
  return list(await git(top, ['log', '-z', '--format=', '--name-only', 'HEAD', '--not', ...(base ? [base] : []), '--remotes', '--'], { ok: [0, 128] })).map((name) => name.trim());
}

/** `''` stands for what nobody can name: all of it without Git, else what was merged in from elsewhere, once something was. */
export function asProven({ tree, ground, hasMoved, own, apart, isBlind }: Sight): Proven {
  if (isBlind) return { ids: { '': tree }, own: [''], unseen: [] };
  return {
    ids: { ...Object.fromEntries([...own, ...apart].map(({ path, id }) => [path, id])), ...(hasMoved && { '': ground! }) },
    own: [...own.map(({ path }) => path), ...apart.filter(({ mine }) => mine).map(({ path }) => path), ...(hasMoved ? [''] : [])],
    unseen: apart.filter(({ mine, by, committed }) => !mine && by.length === 0 && !committed).map(({ path }) => path),
  };
}

/**
 * The files that are not as they were when they were proven. `whose`: only those the goal had a hand in, or also those nobody was seen to
 * change. What only other chats changed never counts. Where nothing of it has a name it is `['']`.
 */
export function changedSince(proven: Proven | null, sight: Sight, whose: 'own' | 'any'): string[] {
  const now = asProven(sight);
  const then = proven ?? { ids: {}, own: [], unseen: [] };
  const watched = [then, now].flatMap(({ own, unseen }) => (whose === 'own' ? own : [...own, ...unseen]));
  const changed = [...new Set(watched)].filter((path) => then.ids[path] !== now.ids[path]);
  return changed.some(Boolean) ? changed.filter(Boolean) : changed;
}

/** The same for somebody who worked in a copy of the folder, which was this tree. */
export async function changedSinceTree({ folder }: GoalNow, tree: string, sight: Sight): Promise<string[]> {
  if (sight.tree === tree) return [];
  const files = sight.isBlind ? null : await filesIn(folder, sight.ground, tree).catch(() => null);
  if (!files) return [''];
  const others = new Set([...sight.passed, ...sight.apart.filter(({ mine, by, committed }) => !mine && (by.length > 0 || committed)).map(({ path }) => path)]);
  const ids = Object.fromEntries(files.map(({ path, id }) => [path, id]));
  return changedSince({ ids, own: [], unseen: Object.keys(ids).filter((path) => !others.has(path)) }, sight, 'any');
}
