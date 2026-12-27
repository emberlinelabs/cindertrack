import type { Act } from '../../protocol/events.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';

type Step = Extract<Act, { kind: 'plan' }>['steps'][number];

/** The last state of a plan, compared with how it began: which steps are new, and which are gone without having been done. */
export function planAsItWent(items: Item[], last: ItemOf<'act'>): (Step & { was: 'new' | 'dropped' | null })[] {
  const plans = items.flatMap((item) => (item.kind === 'act' && item.body.act.kind === 'plan' && item.parent === last.parent ? [item.body.act.steps] : []));
  const now = plans.at(-1) ?? [];
  const first = plans.find((steps) => steps.length > 0) ?? now;
  const names = new Set(now.map(({ text }) => text));
  const began = new Set(first.map(({ text }) => text));
  // Hardly a step has its old name: then it is another plan, and to compare them would say nothing.
  if (![...began].some((text) => names.has(text))) return now.map((step) => ({ ...step, was: null }));
  const before = new Map(plans.flatMap((steps) => steps.map((step) => [step.text, step] as const)));
  const dropped = [...before.values()].filter(({ text, state }) => !names.has(text) && state !== 'done');
  return [...now.map((step) => ({ ...step, was: began.has(step.text) ? null : ('new' as const) })), ...dropped.map((step) => ({ ...step, was: 'dropped' as const }))];
}
