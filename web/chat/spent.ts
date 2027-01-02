import type { ItemOf } from '../../protocol/items.ts';
import { pausedIn } from '../../protocol/worked.ts';
import type { Turn } from './turns.ts';

type Kind = ItemOf<'act'>['body']['act']['kind'];
/** What was done with one kind of tool. `time`: two at once count once. */
export interface Spent { kind: Kind; count: number; failed: number; time: number }

/** On what a finished turn spent its time, the longest first. `rest`: with no tool at work, so the agent thought or wrote. What its subagents did is in the time of calling them. */
export function spentIn({ items, pauses }: Pick<Turn, 'items' | 'pauses'>, took: number): { kinds: Spent[]; rest: number } {
  const acts = items.filter((item): item is ItemOf<'act'> => item.kind === 'act' && item.parent === null);
  const spans = (some: typeof acts) => some.flatMap(({ at, body: { endedAt } }) => (endedAt !== null && endedAt > at ? [{ from: at, to: endedAt }] : []));
  const [from, to] = [Math.min(...items.map(({ at }) => at)), Math.max(...items.map((item) => (item.kind === 'act' ? (item.body.endedAt ?? item.at) : item.at)))];
  // A time without a tool is found like one without work: all at once, and once where two fall together.
  const without = pausedIn(from, to, pauses);
  const timeOf = (some: typeof acts) => pausedIn(from, to, [...pauses, ...spans(some)]) - without;
  const kinds = [...Map.groupBy(acts, ({ body }) => body.act.kind)].map(([kind, its]): Spent => ({ kind, count: its.length, failed: its.filter(({ body }) => body.state === 'failed').length, time: timeOf(its) }));
  return { kinds: kinds.sort((a, b) => b.time - a.time || b.count - a.count), rest: Math.max(0, took - timeOf(acts)) };
}
