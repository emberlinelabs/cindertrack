import { abouts } from '../../adapters/index.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { costOf } from '../stats/prices.ts';
import type { Scale } from '../stats/scale.ts';

type OfTurn = ItemOf<'turn'>['body']['used'];
/** `price` null or left out: the provider did not tell it. */
export type Used = Omit<OfTurn, 'price'> & { price?: number | null };

export interface Turn {
  chatId: string;
  adapter: string;
  model: string | null;
  from: number;
  /** Null: it still runs. */
  to: number | null;
  used: Used;
  /** A key paid for it: nothing of it was taken from the plan. */
  byKey?: boolean;
}

/** What a provider said of the meter of its week. */
export interface Reading {
  at: number;
  share: number;
  resetsAt: number | null;
}

export interface Plan {
  /** The id under which the provider tells of its week. */
  meter: string;
  /** Weighed tokens in a week. */
  week: number;
  /** Weight of a model by a part of its name; 1 for all others. */
  models: Record<string, number>;
}

/**
 * Measured by the owner on 2026-12-23: 1,600,000 cold tokens of Opus are 1 % of a week of their plan, and a token of Sonnet counts about as
 * much. Cache reads "hardly count" and output "counts most" were seen but not measured to a number: 0.01 is our reading of the first, 5 is
 * the ratio of the provider's price list. What a week is worth each agent says itself; one that does not has no plan we can reckon with.
 */
const weights: Used = { input: 1, cacheWritten: 1, cacheRead: 0.01, output: 5 };
export const plans: Record<string, Plan> = Object.fromEntries(abouts().flatMap(({ id, meters }) =>
  meters?.worth ? [[id, { meter: meters.week, week: meters.worth.tokens, models: meters.worth.models }]] : []));

const weightOf = (model: string | null, plan: Plan) => Object.entries(plan.models).find(([part]) => model?.includes(part))?.[1] ?? 1;

/** The share of the plan's week that these tokens are, null without a plan. */
export function shareOf(used: Used, model: string | null, plan: Plan | null): number | null {
  if (!plan) return null;
  const tokens = used.input * weights.input + used.cacheWritten * weights.cacheWritten + used.cacheRead * weights.cacheRead + used.output * weights.output;
  return (tokens * weightOf(model, plan)) / plan.week;
}

/** A cap as a number of tokens, for an agent that keeps a budget of its own. */
export function tokensOf(share: number, model: string | null, plan: Plan | null): number | null {
  return plan && Math.floor((share * plan.week) / weightOf(model, plan));
}

/**
 * What these chats used together. `turns` are those of all chats, so that it can be seen who worked alone; `readings` are by adapter,
 * oldest first; `scale` makes what is reckoned no more than they bear out. `share` is null when none of the chats has a plan; `tokens` counts what no plan covers. `paid`: what a key paid for, in dollars
 * (null: a price is not known), and as the share of the week it would have been. That is work too, and a cap is there for the work.
 */
export interface Spent {
  share: number | null;
  tokens: number;
  paid?: { price: number | null; work: number };
}
export function spent(chatIds: Set<string>, all: Turn[], readings: Record<string, Reading[]>, scale: Scale = () => 1): Spent {
  const byKey = all.filter((turn) => turn.byKey && chatIds.has(turn.chatId));
  const sum = ofPlans(chatIds, all.filter((turn) => !turn.byKey), readings, scale);
  if (byKey.length === 0) return sum;
  const prices = byKey.map(({ used, model }) => costOf(used, model ?? ''));
  const work = byKey.reduce((sum, { used, model, adapter, from }) => sum + (shareOf(used, model, plans[adapter] ?? null) ?? 0) * scale(adapter, from), 0);
  return { ...sum, paid: { price: prices.includes(null) ? null : prices.reduce<number>((sum, one) => sum + one!, 0), work } };
}
/** How much of a cap is gone; null: nobody can tell. */
export const workOf = ({ share, paid }: Spent): number | null => (share === null ? null : share + (paid?.work ?? 0));

function ofPlans(chatIds: Set<string>, turns: Turn[], readings: Record<string, Reading[]>, scale: Scale): Omit<Spent, 'paid'> {
  const mine = turns.filter((turn) => chatIds.has(turn.chatId));
  const adapters = [...new Set(mine.map((turn) => turn.adapter))];
  const withPlan = adapters.filter((adapter) => plans[adapter]);
  const tokens = mine
    .filter((turn) => !plans[turn.adapter])
    .reduce((sum, { used }) => sum + used.input + used.cacheRead + used.cacheWritten + used.output, 0);
  if (adapters.length > 0 && withPlan.length === 0) return { share: null, tokens };
  const share = withPlan.reduce((sum, adapter) => {
    const ofAdapter = turns.filter((turn) => turn.adapter === adapter);
    return sum + shareOfPlan(chatIds, ofAdapter, readings[adapter] ?? [], plans[adapter]!, scale);
  }, 0);
  return { share, tokens };
}

/** Meters move in whole percents, so a smaller difference says less than the reckoning. */
const smallestStep = 0.02;

function shareOfPlan(chatIds: Set<string>, turns: Turn[], readings: Reading[], plan: Plan, scale: Scale): number {
  const inOrder = turns.toSorted((a, b) => a.from - b.from);
  let share = 0;
  let othersUntil = 0;
  for (let first = 0; first < inOrder.length; ) {
    const turn = inOrder[first]!;
    if (!chatIds.has(turn.chatId)) {
      othersUntil = Math.max(othersUntil, turn.to ?? Infinity);
      first++;
      continue;
    }
    let next = first;
    while (next < inOrder.length && chatIds.has(inOrder[next]!.chatId)) next++;
    share += shareOfStretch(inOrder.slice(first, next), othersUntil, inOrder[next]?.from ?? Infinity);
    first = next;
  }
  return share;

  /** Turns with nobody else between them. shortcut: work outside CinderTrack on the same plan is not seen and counts as theirs. */
  function shareOfStretch(stretch: Turn[], othersUntil: number, nextOther: number): number {
    const reckon = (some: Turn[]) => some.reduce((sum, turn) => sum + shareOf(turn.used, turn.model, plan)! * scale(turn.adapter, turn.from), 0);
    const from = stretch[0]!.from;
    const before = readings.findLast(({ at }) => at >= othersUntil && at <= from);
    if (!before) return reckon(stretch);
    // A reading in the middle of a turn would count a part of it twice.
    const isBetweenTurns = (at: number) => stretch.every((turn) => turn.from >= at || (turn.to !== null && turn.to <= at));
    const after = readings.findLast(({ at }) => at > from && at <= nextOther && isBetweenTurns(at));
    if (!after || after.resetsAt !== before.resetsAt || after.share - before.share < smallestStep) return reckon(stretch);
    return after.share - before.share + reckon(stretch.filter((turn) => turn.from >= after.at));
  }
}

/** Half as much again, rounded up to half a percent, until it is more than what is used. */
export function nextCap(cap: number, used: number): number {
  // In thousandths, because 0.02 × 1.5 is a little more than 0.03 in floating numbers.
  const next = Math.max(5, Math.ceil(Math.round(cap * 1.5 * 1e6) / 5000) * 5) / 1000;
  return next > used ? next : nextCap(next, used);
}
