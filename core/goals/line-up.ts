import type { Landing } from '../../protocol/goals.ts';
import type { Store } from '../store/open.ts';

/** One that is to land, or to be taken back. */
export interface Entry {
  goalId: string;
  /** The branch it changes, with its repository: two projects may lie in the same one. */
  branch: string;
  does: 'land' | 'back';
  /** How it was to land when it was pressed. */
  land?: Landing;
  /** Nobody has pressed: it lands at `due` unless the person says no, and only if the rule of the project still holds then. */
  alone?: true;
  due?: number;
  /** Its turn has come. */
  began?: true;
}
/** The command after a landing, put off to the end of a line. `began`: it runs, or was cut off. */
export interface Owed { branch: string; goalId: string; command: string; folder: string; began?: true }

const name = 'landing-line';
const read = (store: Store) => (store.settings.get('all', name) ?? []) as Entry[];

/** What a list says of a goal's place in it: 1 is next. */
export function placeIn(store: Store, goalId: string, now: number): { waitsToLand?: number; landsAt?: number } {
  const all = read(store);
  const entry = all.find((one) => one.goalId === goalId);
  if (!entry || entry.began || entry.does === 'back') return {};
  if (entry.due !== undefined && entry.due > now) return { landsAt: entry.due };
  return { waitsToLand: waitingIn(all, entry.branch, now).findIndex((one) => one.goalId === goalId) + 1 };
}

/** Whether what a goal has landed is being taken back, or was. */
export function backIn(store: Store, goalId: string): { back?: 'doing' | 'done' | 'stuck' } {
  if (read(store).some((one) => one.goalId === goalId && one.does === 'back')) return { back: 'doing' };
  if ((store.settings.get(goalId, 'landed') as { back?: unknown } | null)?.back) return { back: 'done' };
  return store.settings.get(goalId, 'stuckBack') === true ? { back: 'stuck' } : {};
}

const waitingIn = (all: Entry[], branch: string, now: number) => all.filter((one) => one.branch === branch && !one.began && (one.due === undefined || one.due <= now));

/** One line for each branch: what changes it does so one after the other. It stands in the settings, so that the next core goes on with it. */
export function lineUp(store: Store, now: () => number) {
  /** Whoever stands in it is told that places have changed. */
  function write(change: (all: Entry[]) => Entry[]): void {
    store.inOne(() => {
      const before = read(store);
      const after = change(before);
      store.settings.set('all', name, after.length > 0 ? after : null);
      for (const id of new Set([...before, ...after].map(({ goalId }) => goalId))) {
        const goal = store.goals.get(id);
        if (goal) store.goals.change(id, { state: goal.state });
      }
    });
  }
  const owedAll = () => (store.settings.get('all', 'landing-owed') ?? []) as Owed[];

  return {
    all: () => read(store),
    of: (goalId: string): Entry | null => read(store).find((one) => one.goalId === goalId) ?? null,
    /** At the end; one that stands there already keeps its place. */
    add: (entry: Entry): void => write((all) => (all.some(({ goalId }) => goalId === entry.goalId) ? all.map((one) => (one.goalId === entry.goalId ? entry : one)) : [...all, entry])),
    begins: (goalId: string): void => write((all) => all.map((one) => (one.goalId === goalId ? { ...one, began: true } : one))),
    done: (goalId: string): void => write((all) => all.filter((one) => one.goalId !== goalId)),
    /** Whose turn it is; one that had begun is ended first. */
    next(branch: string): Entry | null {
      const all = read(store);
      return all.find((one) => one.branch === branch && one.began) ?? waitingIn(all, branch, now())[0] ?? null;
    },
    waiting: (branch: string): Entry[] => waitingIn(read(store), branch, now()),
    owed: (branch: string): Owed | null => owedAll().find((one) => one.branch === branch) ?? null,
    allOwed: owedAll,
    owe(branch: string, owed: Omit<Owed, 'branch'> | null): void {
      const others = owedAll().filter((one) => one.branch !== branch);
      const all = owed ? [...others, { branch, ...owed }] : others;
      store.settings.set('all', 'landing-owed', all.length > 0 ? all : null);
    },
  };
}
