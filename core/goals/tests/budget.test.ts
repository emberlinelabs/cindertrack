import assert from 'node:assert/strict';
import { test } from 'node:test';

import { nextCap, plans, shareOf, spent, tokensOf, workOf, type Plan, type Reading, type Turn } from '../budget.ts';

const nothing = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
const claude = plans.claude!;
const near = (is: number | null, wanted: number) => assert.ok(is !== null && Math.abs(is - wanted) < 1e-9, `${is} is not ${wanted}`);

/** One percent of a week in cold tokens. */
const percent = { ...nothing, cacheWritten: 1_600_000 };

const turn = (chatId: string, from: number, to: number | null, used = percent, adapter = 'claude'): Turn => ({
  chatId, adapter, model: 'claude-opus-5-6', from, to, used,
});
const reading = (at: number, share: number, resetsAt = 900): Reading => ({ at, share, resetsAt });

test('1,600,000 cold tokens are 1 % of the week, of Opus as of Sonnet; the cache hardly counts, output counts most', () => {
  near(shareOf(percent, 'claude-opus-5-6', claude), 0.01);
  near(shareOf(percent, 'claude-sonnet-5-6', claude), 0.01);
  near(shareOf({ ...nothing, input: 1_600_000 }, null, claude), 0.01);
  assert.ok(shareOf({ ...nothing, cacheRead: 1_600_000 }, null, claude)! < 0.001);
  assert.ok(shareOf({ ...nothing, output: 1_600_000 }, null, claude)! > 0.01);
  assert.equal(shareOf(percent, 'x', null), null);
});

test('an agent with a budget of its own gets the same cap in tokens', () => {
  const plan: Plan = { meter: 'week', week: 1000, models: { small: 0.5 } };
  assert.equal(tokensOf(0.02, 'large', plan), 20);
  assert.equal(tokensOf(0.02, 'a-small-one', plan), 40);
  assert.equal(tokensOf(0.02, 'large', null), null);
});

test('the turns of all chats of a goal are summed, those of others are not', () => {
  const turns = [turn('maker', 0, 10), turn('helper', 5, 20), turn('stranger', 30, 40)];
  near(spent(new Set(['maker', 'helper']), turns, {}).share, 0.02);
});

test('an agent without a meter counts tokens and says so', () => {
  const used = { input: 1, cacheRead: 2, cacheWritten: 3, output: 4 };
  assert.deepEqual(spent(new Set(['a']), [turn('a', 0, 10, used, 'nameless')], {}), { share: null, tokens: 10 });
  const mixed = spent(new Set(['a', 'b']), [turn('a', 0, 10, used, 'nameless'), turn('b', 0, 10)], {});
  near(mixed.share, 0.01);
  assert.equal(mixed.tokens, 10, 'only what no meter covers');
  assert.deepEqual(spent(new Set(['a']), [], {}), { share: 0, tokens: 0 });
});

test('two real readings are believed before the reckoning, when nobody else worked between them', () => {
  const mine = new Set(['a']);
  const share = (turns: Turn[], readings: Reading[]) => spent(mine, turns, { claude: readings }).share;
  const alone = [turn('a', 10, 20), turn('a', 30, 40)];
  near(share(alone, [reading(5, 0.1), reading(45, 0.15)]), 0.05);
  near(share(alone, [reading(5, 0.1), reading(25, 0.15)]), 0.06);
  near(share([...alone, turn('a', 50, null)], [reading(5, 0.1), reading(45, 0.15)]), 0.06);
  near(share([...alone, turn('b', 22, 28)], [reading(5, 0.1), reading(45, 0.15)]), 0.02);
  near(share([turn('b', 0, 15), ...alone], [reading(5, 0.1), reading(45, 0.15)]), 0.02);
  near(share(alone, [reading(5, 0.1), reading(35, 0.15)]), 0.02);
  near(share(alone, [reading(5, 0.1), reading(45, 0.11)]), 0.02);
  near(share(alone, [reading(5, 0.9, 25), reading(45, 0.95, 925)]), 0.02);
  near(share(alone, [reading(45, 0.15)]), 0.02);
});

test('the next step is half as much again, to a half percent, and above what is used', () => {
  assert.equal(nextCap(0.02, 0.02), 0.03);
  assert.equal(nextCap(0.03, 0.031), 0.045);
  assert.equal(nextCap(0.045, 0.045), 0.07);
  assert.equal(nextCap(0.02, 0.031), 0.045);
  assert.equal(nextCap(0, 0), 0.005);
});

test('what a key paid for takes nothing from the plan, is money, and counts for a cap as the work it is', () => {
  const byKey = { ...turn('a', 20, 30), byKey: true };
  const both = spent(new Set(['a']), [turn('a', 0, 10), byKey], {});
  near(both.share, 0.01);
  near(both.paid!.work, 0.01);
  near(both.paid!.price, 1.6 * 5);
  near(workOf(both), 0.02);
  assert.equal(spent(new Set(['a']), [{ ...byKey, model: 'unheard-of' }], {}).paid!.price, null);
  // The meter moved for the turn of the plan alone.
  near(spent(new Set(['a']), [turn('a', 0, 10), byKey, turn('a', 40, 50)], { claude: [reading(0, 0.1), reading(60, 0.15)] }).share, 0.05);
  assert.equal(spent(new Set(['b']), [turn('b', 0, 10), byKey], {}).paid, undefined);
});
