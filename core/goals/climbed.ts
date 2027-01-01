import type { Worth } from '../../protocol/services.ts';
import type { Store } from '../store/open.ts';
import { tokensIn } from '../stats/stats.ts';
import type { Climbed } from './climb.ts';

/** A goal that is over, as far as it can be held against others. */
export interface Ended {
  /** Agent and model; only goals of one of these are compared. */
  by: string;
  effort: string | null;
  /** Null: it did not climb. */
  climbed: Pick<Climbed, 'effort'>[] | null;
  share: number | null;
  tokens: number;
}

/** So many goals on each side say what is usual. */
const fewest = 10;
const middleOf = (values: number[]): number | null => {
  const inOrder = values.toSorted((a, b) => a - b);
  return inOrder.length < fewest ? null : (inOrder[(inOrder.length - 1) >> 1]! + inOrder[inOrder.length >> 1]!) / 2;
};
const mostOf = <T>(some: T[]): T | undefined => [...Map.groupBy(some, (one) => one).values()].sort((a, b) => b.length - a.length)[0]?.[0];

/** What goals took that began with little effort, beside those of the same agent and model that had one effort from the beginning. Null: none has climbed. */
export function worthOf(goals: Ended[]): Worth | null {
  const by = mostOf(goals.filter(({ climbed }) => climbed !== null).map((goal) => goal.by));
  if (by === undefined) return null;
  const mine = goals.filter((goal) => goal.by === by);
  const low = mine.filter(({ climbed }) => climbed !== null);
  const others = mine.filter(({ climbed }) => climbed === null);
  const effort = mostOf(others.map((goal) => goal.effort)) ?? null;
  const before = others.filter((goal) => goal.effort === effort);
  // An agent whose plan has no meter is counted by its tokens.
  const unit = [...low, ...before].every(({ share }) => share !== null) ? 'share' : 'tokens';
  const middle = (some: Ended[]) => middleOf(some.map(({ share, tokens }) => (unit === 'share' ? share! : tokens)));
  return {
    unit,
    low: { goals: low.length, first: low.filter(({ climbed }) => new Set(climbed!.map((one) => one.effort)).size === 1).length, median: middle(low) },
    before: { goals: before.length, effort, median: middle(before) },
  };
}

/** The goals that ended well, were made by one agent with one model, and for which no key paid. The whole cost counts: tries that failed and helpers too. */
export function endedIn(store: Store): Ended[] {
  const parts = Map.groupBy(store.stats.byGoal({ from: '0000-01-01', to: '9999-12-31', projectId: null }), ({ key }) => key);
  return store.goals.list().flatMap((goal): Ended[] => {
    const its = parts.get(goal.id) ?? [];
    const [first] = its;
    if (goal.state !== 'done' || store.settings.get(goal.id, 'asIs') || !first || its.some(({ byKey, adapter, model }) => byKey || adapter !== first.adapter || model !== first.model)) return [];
    const climbed = store.settings.get(goal.id, 'efforts') as Climbed[] | null;
    return [{
      by: JSON.stringify([first.adapter, first.model]), effort: store.chats.get(goal.leadChatId)!.options.effort, climbed,
      share: goal.usedShare, tokens: its.reduce((sum, part) => sum + tokensIn(part), 0),
    }];
  });
}
