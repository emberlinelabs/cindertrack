import { expect, test } from 'vitest';
import { chosenOf, fillOf, groupsOf, heardOf, isNearEnd, plansIn, type AgentPlan, type Fill, type Meter } from '../plans.ts';

const hour = 3_600_000;
const now = 1_000 * 24 * hour;
const meter = (span: Meter['span'], share: number, more: Partial<Meter> = {}): Meter => ({ id: `${more.only ?? ''}${span}`, span, only: null, share, resetsAt: now + hour, blocked: share >= 1, at: now, ...more });
const plan = (...meters: Meter[]): AgentPlan => ({ adapter: 'a', label: 'A', held: [], meters });

test('the fullest meter for all models counts; one for some models does not, however full', () => {
  expect(fillOf(plan(meter('5h', 0.12), meter('week', 0.03), meter('week', 0.95, { only: 'opus' })), now)!.meter.span).toBe('5h');
  expect(fillOf(plan(meter('5h', 0.02), meter('week', 0.3)), now)!.meter.share).toBe(0.3);
});

test('a plan of pools shows the fullest, and is used up only when each of them is: until the first begins anew', () => {
  const [gemini, others] = [(share: number, resetsAt = now + hour) => meter('week', share, { only: 'Gemini', resetsAt }), (share: number, resetsAt = now + 3 * hour) => meter('week', share, { only: 'Claude and GPT', resetsAt })];
  expect(fillOf(plan(gemini(0.1), others(1)), now)).toMatchObject({ isUsedUp: false, until: null, meter: { share: 1 } });
  expect(fillOf(plan(gemini(1), others(1)), now)).toMatchObject({ isUsedUp: true, until: now + hour });
});

test('used up until the last meter that stops it begins anew, or nobody knows when', () => {
  expect(fillOf(plan(meter('5h', 1), meter('week', 1, { resetsAt: now + 9 * hour })), now)!.until).toBe(now + 9 * hour);
  expect(fillOf(plan(meter('5h', 1), meter('week', 1, { resetsAt: null })), now)).toMatchObject({ isUsedUp: true, until: null });
});

test('what was said long ago of a time that is over says nothing; of one that runs on it does; a time that ended today is empty', () => {
  const old = { at: now - 30 * 24 * hour };
  expect(fillOf(plan(meter('week', 0.9, { ...old, resetsAt: now - 24 * hour }), meter('5h', 0.5, { ...old, resetsAt: null })), now)).toBeNull();
  expect(fillOf(plan(meter('month', 0.4, { at: now - 5 * 24 * hour })), now)!.meter.share).toBe(0.4);
  expect(fillOf(plan(meter('5h', 1, { at: now - 6 * hour, resetsAt: now - hour })), now)).toMatchObject({ isUsedUp: false, meter: { share: 0 } });
});

test('5h, 7d, 30d in this order, those for all models before the pools', () => {
  const groups = groupsOf(heardOf(plan(meter('week', 0, { only: 'opus' }), meter('month', 0), meter('week', 0), meter('5h', 0), meter(null, 0, { id: 'overage' })), now));
  expect(groups.map(({ name, meters }) => [name, ...meters.map(({ span }) => span)])).toEqual([[null, '5h', 'week', 'month'], ['opus', 'week'], ['overage', null]]);
});

test('near its end from the 80 % a person reads', () => {
  expect([0.794, 0.796, 0.8].map((share) => isNearEnd({ share, blocked: false }))).toEqual([false, true, true]);
});

test('at the foot: the agent of the chat, else the plan nearest to its end; or those that were chosen, in their order, as far as they say something', () => {
  const fills = [['claude', 0.1], ['codex', 0.6], ['opencode', 0.3]].map(([adapter, share]) => ({ ...fillOf(plan(meter('week', share as number)), now), adapter, payer: adapter }) as Fill);
  const ids = (...asked: [Parameters<typeof chosenOf>[1], string | null]) => chosenOf(fills, ...asked).map(({ adapter }) => adapter);
  expect([ids('chat', 'claude'), ids('chat', null), ids('chat', 'pi')]).toEqual([['claude'], ['codex'], ['codex']]);
  expect([ids(['opencode', 'gone', 'claude'], 'codex'), ids([], 'codex')]).toEqual([['opencode', 'claude'], []]);
});

test('each of several accounts has a plan by itself, the first by its name; the chat of one shows that one at the foot', () => {
  const its = { adapter: 'agy', label: 'Agy', held: [], meters: [meter('week', 0.6)], accountName: 'Home', accounts: [{ id: 'w', name: 'Work', held: [], meters: [meter('week', 0.1)] }] };
  const all = plansIn({ agents: [its, plan(meter('week', 0.2))] });
  expect(all.map(({ payer, who, meters }) => [payer, who, meters[0]!.share])).toEqual([['agy', 'Home', 0.6], ['agy@w', 'Work', 0.1], [undefined, undefined, 0.2]]);
  const fills = all.map((one) => fillOf(one, now)!);
  expect(chosenOf(fills, 'chat', 'agy@w').map(({ label }) => label)).toEqual(['Agy, Work']);
  expect(chosenOf(fills, ['agy'], null).map(({ label }) => label)).toEqual(['Agy, Home']);
});
