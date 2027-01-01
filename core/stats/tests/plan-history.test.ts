import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { PlanHistorySchema } from '../../../protocol/plan-history.ts';
import { StatsSchema } from '../../../protocol/stats.ts';
import { openStore } from '../../store/open.ts';
import { addChat } from '../../store/tests/help.ts';
import { planHistoryOf } from '../plan-history.ts';
import { createStats } from '../stats.ts';

const hour = 60 * 60_000;
const day = 24 * hour;
// The clocks of Berlin go back on 25 October 2026: that week has 169 hours by the wall and 168 by the meter.
const from = Date.UTC(2026, 9, 21, 1);
const to = from + 7 * day;

function world(t: TestContext, now: number) {
  const store = openStore('');
  t.after(() => store.close());
  store.settings.set('all', 'days-zone', 'Europe/Berlin');
  const stats = createStats({ store, now: () => now });
  let n = 0;
  return {
    store,
    read: (adapter: string, id: string, at: number, share: number, resetsAt: number | null) => store.planReadings.add(adapter, [{ id, share, resetsAt, blocked: false }], at),
    turn(chatId: string, at: number, output: number, model: string, byKey = false) {
      const { epoch, runnerSeq } = store.chats.get(chatId)!;
      const turnId = `t${++n}`;
      const events = [{ type: 'turn-began', turnId }, { type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output, model, ...(byKey && { byKey }) }, { type: 'turn-over', turnId, how: 'done' }] as never[];
      store.foldEvents(chatId, epoch, events.map((event, index) => ({ seq: runnerSeq + index + 1, at: at + index, event })));
      stats.count(chatId);
    },
    stats,
    history: async (adapter: string) => PlanHistorySchema.parse(await planHistoryOf(store, adapter, now)),
  };
}
const round = (value: number | null) => (value === null ? null : Math.round(value * 1000) / 1000);

test('a week by its days of 24 hours, also where the clocks change: what the meter said, what was spent, and where it was set back', async (t) => {
  const now = from + 4.5 * day;
  const { store, read, turn, history, stats } = world(t, now);
  read('claude', 'seven_day', from - 2 * day, 0.7, from + 20_000);
  for (const [days, share] of [[0.51, 0.1], [0.6, 0.096], [1.51, 0.5], [2.51, 0.8], [2.6, 0], [4.2, 0.05]] as const) read('claude', 'seven_day', from + days * day, share, to + Math.round(days * 1000));
  read('claude', 'seven_day_fable', from + day, 0.2, to);
  addChat(store, 'a', { adapter: 'claude' });
  addChat(store, 'helper', { adapter: 'claude', parentChatId: 'a' });
  addChat(store, 'other', { adapter: 'codex' });
  turn('a', from - hour, 1000, 'claude-opus-5-6');
  turn('a', from + 60_000, 1_000_000, 'claude-opus-5-6');
  turn('helper', from + 3 * day - 60_000, 500_000, 'claude-sonnet-5-6');
  turn('a', from + 3 * day + 60_000, 1_000_000, 'claude-new-9');
  turn('a', from + 3 * day + 120_000, 7, 'claude-opus-5-6', true);
  turn('other', from + day, 9, 'gpt-6');

  const { meters } = await history('claude');
  assert.deepEqual(meters.map(({ id, only, periods }) => [id, only, periods.length]), [['seven_day', null, 2], ['seven_day_fable', 'fable', 1]]);
  const [week, before] = meters[0]!.periods;
  assert.ok(Math.abs(week!.from - from) < hour);
  assert.deepEqual([round(week!.share), round(week!.rose)], [0.05, 0.85], 'that it was set back takes nothing from what was used');
  assert.deepEqual(week!.setBack.map((one) => [one.from, one.to]), [[0.8, 0]]);
  assert.deepEqual(week!.days.map(round), [0.1, 0.4, -0.5, null, 0.05], 'a day of which nothing was heard is no zero');
  assert.deepEqual(week!.points.map(({ share }) => share), [0.1, 0.5, 0.8, 0, 0.05]);
  assert.deepEqual(week!.hours.map(({ hour: which, share }) => [which, round(share)]), [[12, 0.1], [36, 0.4], [60, 0.3], [100, 0.05]]);
  assert.deepEqual(week!.spent, [
    { day: 0, model: 'claude-opus-5-6', tokens: 1_000_000, price: 20 },
    { day: 2, model: 'claude-sonnet-5-6', tokens: 500_000, price: 5 },
    { day: 3, model: 'claude-new-9', tokens: 1_000_000, price: null },
  ], 'nothing a key paid for, and no price that nobody knows');
  assert.deepEqual([before!.share, before!.spent.map(({ tokens }) => tokens)], [0.7, [1000]]);
  assert.deepEqual(meters[1]!.periods[0]!.spent, []);

  // What the page lists for that week: the same turns, from the same minute on.
  const about = { adapter: 'claude', meter: 'seven_day' };
  const listed = StatsSchema.parse(stats.of({ ...about, begins: week!.from }));
  assert.deepEqual(listed.chats.map(({ chatId, helpers, turns, output }) => [chatId, helpers, turns, output]), [['a', 1, 4, 2_500_007]], 'what a helper used stands with its chat, and no other agent does');
  assert.ok(Math.abs(listed.total.share! - 0.05) < 1e-9, 'no more than the card beside it says');
  assert.deepEqual([listed.meters, listed.before, listed.total.byKey?.tokens], [[{ adapter: 'claude', said: 0.05, reckoned: listed.total.share }], null, 7]);
  assert.equal(listed.models.reduce((sum, one) => sum + one.output, 0) - 7, week!.spent.reduce((sum, { tokens }) => sum + tokens, 0));
  const { efforts } = stats.byEffort({ ...about, begins: week!.from });
  assert.deepEqual([efforts.length, efforts[0]!.output], [1, 2_500_007]);
  assert.ok(Math.abs(efforts[0]!.share! - 0.05) < 1e-9);
  const last = stats.of({ ...about, begins: before!.from });
  assert.deepEqual([last.total.output, last.total.turns], [1000, 1], 'what ended an hour before the reset is of the week before');
  assert.throws(() => stats.of({ ...about, begins: from - 30 * day }), /no such period/);
  assert.throws(() => stats.of({ adapter: 'claude', meter: 'five_hour', begins: from }), /no such period/);
  assert.deepEqual([meters[0]!.why, round(meters[0]!.ahead!.share)], ['lasts', 0.083]);
});

test('pools with a model each, months from one end to the next, one reading alone, and a reset that moves with the time while nothing is used', async (t) => {
  const now = to;
  const { store, read, turn, history, stats } = world(t, now);
  for (const pool of ['Gemini models', 'Claude and GPT models']) read('antigravity', `${pool}:7d`, now - hour, 0.3, now + day);
  for (let days = 5; days >= 0; days--) read('codex', '7d', now - days * day, 0, now - days * day + 7 * day);
  read('opencode', '30d', Date.UTC(2026, 8, 20), 0.6, Date.UTC(2026, 9, 1));
  read('opencode', '30d', now - hour, 0.2, Date.UTC(2026, 10, 1));
  for (const [at, share, ends] of [[-9, 0.4, -6], [-7, 0.9, -6], [-1, 0.2, 3]] as const) read('opencode', '5h', now + at * hour, share, now + ends * hour);
  addChat(store, 'g', { adapter: 'antigravity' });
  turn('g', now - 2 * hour, 10, 'gemini-4-neon');
  turn('g', now - hour, 20, 'gpt-6');

  const pools = (await history('antigravity')).meters;
  assert.deepEqual(pools.map(({ only, periods }) => [only, periods[0]!.points.length, periods[0]!.spent.map(({ model }) => model)]), [['Claude and GPT models', 1, ['gpt-6']], ['Gemini models', 1, ['gemini-4-neon']]]);
  const listed = stats.of({ adapter: 'antigravity', meter: 'Gemini models:7d', begins: pools[1]!.periods[0]!.from });
  assert.deepEqual([listed.models.map(({ model }) => model), listed.total.share, listed.meters], [['gemini-4-neon'], null, []], 'one pool alone, and nobody knows what a week is worth here');
  assert.deepEqual((await history('codex')).meters[0]!.periods.map(({ share }) => share), [0]);
  const { meters: [month], windows } = await history('opencode');
  assert.deepEqual(month!.periods.map(({ from: begins, days }) => [begins, days.length]), [[Date.UTC(2026, 9, 1), 28], [Date.UTC(2026, 8, 1), 30]]);
  store.planReadings.add('copilot', [{ id: '30d', share: 0.2, resetsAt: Date.UTC(2026, 10, 1), blocked: false }], Date.UTC(2026, 9, 1, 3));
  assert.deepEqual((await history('copilot')).meters[0]!.periods.map(({ from: begins, days }) => [begins, days[0]]), [[Date.UTC(2026, 9, 1), 0.2]], 'a month of 31 days has its first day, also where the one before is not known');
  store.planReadings.add('copilot', [{ id: '30d', share: 0.1, resetsAt: Date.UTC(2026, 8, 1), blocked: false }], Date.UTC(2026, 7, 9));
  assert.deepEqual((await history('copilot')).meters[0]!.periods.map(({ from: begins }) => begins), [Date.UTC(2026, 9, 1), Date.UTC(2026, 7, 1)], 'nor by one that is longer ago');
  assert.deepEqual(windows.map(({ last }) => last.map(({ share }) => share)), [[0.9, 0.2]]);
  assert.deepEqual(await history('nobody'), { meters: [], windows: [] });
});

test('of several accounts with one agent each has the turns of its own chats', async (t) => {
  const { store, read, turn, history } = world(t, from + 2 * day);
  for (const [payer, share] of [['antigravity', 0.6], ['antigravity@w', 0.1]] as const) read(payer, '7d', from + day, share, to);
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  addChat(store, 'mine', { adapter: 'antigravity' });
  addChat(store, 'own', { adapter: 'antigravity', options: { ...options, account: 'own' } });
  addChat(store, 'work', { adapter: 'antigravity', options: { ...options, account: 'w' } });
  turn('mine', from + hour, 10, 'gemini');
  turn('own', from + hour, 200, 'gemini');
  turn('work', from + hour, 3000, 'gemini');
  const tokensOf = async (payer: string) => (await history(payer)).meters.map(({ periods }) => periods[0]!.spent.map(({ tokens }) => tokens));
  assert.deepEqual([await tokensOf('antigravity'), await tokensOf('antigravity@w')], [[[210]], [[3000]]]);
  // Another agent takes over, and then the same one with the other account: what was used stays with the one that paid.
  store.stats.leaveTo('work', 'antigravity', 'w');
  store.chats.change('work', { adapter: 'claude', options: { ...options } });
  assert.deepEqual([await tokensOf('antigravity'), await tokensOf('antigravity@w')], [[[210]], [[3000]]]);
  store.chats.change('work', { adapter: 'antigravity', options: { ...options, account: 'own' } });
  assert.deepEqual([await tokensOf('antigravity'), await tokensOf('antigravity@w')], [[[210]], [[3000]]]);
});
