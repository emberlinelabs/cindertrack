import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { ActivitySchema, ChatStatsSchema, FlowSchema, StatsSchema, ToolsSchema, TurnsSchema } from '../../../protocol/stats.ts';
import { openWorld, until } from '../../chats/tests/world.ts';
import { openStore, type Store } from '../../store/open.ts';
import { addChat, freshFile } from '../../store/tests/help.ts';
import { openHouse } from '../../tests/house.ts';
import { activityOf, chatStatsOf } from '../board.ts';
import { flowOf, flowOfGoal } from '../flow.ts';
import { costOf } from '../prices.ts';
import { statsRoutes } from '../routes.ts';
import { createStats } from '../stats.ts';
import { turnsOf } from '../turns.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';
const hour = 60 * 60_000;
const day = 24 * hour;
const noon = Date.UTC(2026, 11, 1, 12);
const model = 'claude-opus-5-6';
const million = { input: 1e6, cacheRead: 0, cacheWritten: 0, output: 0 };
const near = (value: number | null, wanted: number) => assert.ok(value !== null && Math.abs(value - wanted) < 1e-9, `${value} is not ${wanted}`);

function world(t: TestContext) {
  const file = freshFile(t);
  let store = openStore(file);
  store.settings.set('all', 'days-zone', 'UTC');
  let stats = createStats({ store, now: () => noon });
  t.after(() => store.close());
  let turns = 0;
  /** Events of a runner at a time, and what the core does with them. */
  function tell(chatId: string, at: number, ...events: AgentEvent[]) {
    const { epoch, runnerSeq } = store.chats.get(chatId)!;
    store.inOne(() => {
      store.foldEvents(chatId, epoch, events.map((event, index) => ({ seq: runnerSeq + index + 1, at, event })));
      for (const event of events) stats.heard(chatId, event);
    });
  }
  return {
    get store() { return store; },
    get stats() { return stats; },
    chat: (id: string, part = {}) => {
      addChat(store, id, { adapter: 'claude', model, ...part });
      store.beginRun(id, `run-${id}`);
    },
    tell,
    turn(chatId: string, from: number, took: number, used: Partial<typeof million> & { cacheMs?: number; context?: number; by?: string; byKey?: boolean; price?: number }) {
      const turnId = `t${++turns}`;
      const { context, by = model, ...rest } = used;
      tell(chatId, from, { type: 'turn-began', turnId });
      tell(chatId, from + took, { type: 'used', ...million, input: 0, ...rest, model: by, ...(context && { context: { used: context, size: 1e6 } }) }, { type: 'turn-over', turnId, how: 'done' });
      return turnId;
    },
    again() {
      stats.close();
      store.close();
      store = openStore(file);
      stats = createStats({ store, now: () => noon });
    },
  };
}

test('each day says which agent used what, and how often agents used each kind of tool, in the days of the person', (t) => {
  const w = world(t);
  w.chat('a');
  w.chat('b', { adapter: 'codex', projectId: 'p' });
  w.chat('old');
  w.turn('a', noon - day, hour, { output: 1000 });
  w.turn('b', noon - day, hour, { output: 200 });
  w.turn('b', noon, hour, { output: 30 });
  const [yesterday, today] = w.stats.of({}).days;
  assert.deepEqual([yesterday!.agents, today!.agents].map((some) => some!.map(({ adapter, tokens, time }) => [adapter, tokens, time])), [[['claude', 1000, hour], ['codex', 200, hour]], [['codex', 30, hour]]]);

  const act = (itemId: string, kind: 'run' | 'read', state: 'ok' | 'failed' = 'ok'): AgentEvent => ({ type: 'act', itemId, act: kind === 'run' ? { kind, command: 'x' } : { kind, path: '/x' }, state });
  w.tell('a', noon - day, act('1', 'run'), act('2', 'run', 'failed'), act('3', 'read'));
  w.tell('a', noon, act('4', 'run'));
  w.tell('b', noon, act('5', 'read'));
  w.turn('old', noon - 20 * day, hour, {});
  w.tell('old', noon - 20 * day, act('6', 'run'));
  const said = ToolsSchema.parse(w.stats.tools({}));
  assert.deepEqual([said.from, said.to], ['2026-11-18', '2026-12-01'], 'no more than two weeks at once');
  assert.deepEqual(said.kinds, [
    { kind: 'run', count: 3, failed: 1, days: [{ day: '2026-11-30', count: 2 }, { day: '2026-12-01', count: 1 }] },
    { kind: 'read', count: 2, failed: 0, days: [{ day: '2026-11-30', count: 1 }, { day: '2026-12-01', count: 1 }] },
  ]);
  assert.equal(w.stats.tools({ adapter: 'codex' }).kinds[0]!.count, 1);
  assert.deepEqual(w.stats.tools({ from: '2026-11-11', to: '2026-11-11' }).kinds.map(({ count }) => count), [1]);
  assert.deepEqual(w.stats.tools({ from: '2026-12-05' }).kinds, [], 'days that are still to come, or end before they begin');
});

test('tokens, time, share of the plan and price by day, project, agent, model, chat, goal and helper', (t) => {
  const w = world(t);
  w.chat('lead');
  w.chat('fox', { parentChatId: 'lead' });
  w.store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
  w.chat('other', { projectId: 'q', adapter: 'nameless', model: 'unheard-of' });
  w.store.goals.add({ id: 'g', projectId: 'p', leadChatId: 'lead', title: 'G', wish: '', state: 'working', round: 1, question: null, capShare: null, usedShare: null, land: { how: 'commit', into: null, after: null }, folder: '/w', branch: null, base: null, cutFrom: null, createdAt: noon - day, changedAt: 1, endedAt: null });
  w.store.goalChats.add({ goalId: 'g', chatId: 'lead', round: 1, role: 'maker' });

  w.turn('lead', noon - 2 * day, hour, million);
  w.turn('lead', noon, hour, { output: 1e6 });
  w.turn('fox', noon, 2 * hour, { cacheRead: 1e6 });
  w.turn('other', noon, 1000, { input: 5, by: 'unheard-of' });

  const all = StatsSchema.parse(w.stats.of({}));
  assert.deepEqual([all.from, all.to, all.zone], ['2026-11-02', '2026-12-01', 'UTC']);
  assert.deepEqual([all.total.turns, all.total.time, all.total.input, all.total.output, all.total.cacheRead, all.total.unpriced], [4, 4 * hour + 1000, 1e6 + 5, 1e6, 1e6, 5]);
  near(all.total.share, (1e6 + 5e6 + 1e4) / 160e6);
  near(all.total.price, 4 + 20 + 0.2);
  assert.deepEqual(all.days.map(({ day, turns }) => [day, turns]), [['2026-11-29', 1], ['2026-12-01', 3]]);
  assert.deepEqual(all.projects.map(({ projectId, name, turns }) => [projectId, name, turns]), [['p', 'P', 3], ['q', 'Q', 1]]);
  assert.deepEqual(all.agents.map(({ adapter, share }) => [adapter, share !== null]), [['claude', true], ['nameless', false]]);
  assert.deepEqual(all.models.map((one) => [one.model, one.price !== null]), [[model, true], ['unheard-of', false]]);
  assert.deepEqual(all.chats.map(({ chatId, helpers, turns, time }) => [chatId, helpers, turns, time]), [['lead', 1, 3, 4 * hour], ['other', 0, 1, 1000]], 'a helper counts with the chat that called it');
  assert.deepEqual([all.chatCount, all.longest, all.before], [2, { chatId: 'lead', title: all.chats[0]!.title, time: 4 * hour }, null]);
  assert.deepEqual(all.goals.map(({ goalId, turns, output, input }) => [goalId, turns, output, input]), [['g', 2, 1e6, 0]], 'with its helper, without what was before it');
  assert.deepEqual([all.own.turns, all.helpers.turns], [3, 1]);

  const some = w.stats.of({ from: '2026-12-01', to: '2026-12-01', project: 'p' });
  assert.deepEqual([some.total.turns, some.total.input, some.projects.length], [2, 0, 1]);
});

test('a cache that was kept, one that ran out, and what that cost', (t) => {
  const w = world(t);
  w.chat('c');
  const cacheMs = 5 * 60_000;
  w.turn('c', noon, 1000, { cacheWritten: 100_000, context: 100_000, cacheMs });
  w.turn('c', noon + 60_000, 1000, { cacheRead: 100_000, cacheWritten: 1000, context: 101_000, cacheMs });
  w.turn('c', noon + hour, 1000, { cacheWritten: 102_000, context: 102_000, cacheMs });
  const { total } = w.stats.of({});
  assert.deepEqual([total.warm, total.cold, total.lost.tokens], [1, 1, 101_000], 'the first turn had nothing to lose');
  near(total.lost.share, (101_000 * (1 - 0.01)) / 160e6);
  near(total.lost.price, (101_000 * (5 - 0.2)) / 1e6);
  w.turn('c', noon + hour + 60_000, 1000, { cacheWritten: 102_000, context: 102_000, cacheMs, by: 'claude-sonnet-5-6' });
  assert.equal(w.stats.of({}).total.cold, 2, 'another model has a cache of its own');
});

test('a turn in which a small model helped along counts for the model that answered', (t) => {
  const w = world(t);
  w.chat('c');
  w.tell('c', noon, { type: 'turn-began', turnId: 'a' }, { type: 'used', ...million, model }, { type: 'used', ...million, input: 9, model: 'claude-haiku-5-5', aside: true }, { type: 'turn-over', turnId: 'a', how: 'done' });
  assert.deepEqual(w.stats.of({}).models.map((one) => [one.model, one.input]), [[model, 1e6 + 9]]);
});

test('a day is one of the person, and a day that is over stays the one it was', (t) => {
  const w = world(t);
  w.chat('c');
  w.stats.setZone('Asia/Ho_Chi_Minh');
  w.turn('c', Date.UTC(2026, 10, 30, 17, 0), 60_000, million);
  assert.deepEqual(w.stats.of({}).days.map((one) => one.day), ['2026-12-01']);
  w.stats.setZone('America/New_York');
  w.turn('c', Date.UTC(2026, 11, 1, 3, 0), 60_000, million);
  assert.deepEqual(w.stats.of({}).days.map((one) => one.day), ['2026-11-30', '2026-12-01']);
  assert.throws(() => w.stats.setZone('Mars/Base'), /no time zone/);
});

test('each turn is added up once: over a restart, for a chat of before, when it was taken back, and one lost without a word', (t) => {
  const w = world(t);
  w.chat('c');
  const { epoch } = w.store.chats.get('c')!;
  // As an older core has left it: nobody counted.
  w.store.foldEvents('c', epoch, [
    { seq: 1, at: noon, event: { type: 'turn-began', turnId: 'old' } },
    { seq: 2, at: noon, event: { type: 'used', ...million } },
    { seq: 3, at: noon + 1, event: { type: 'turn-over', turnId: 'old', how: 'done' } },
  ]);
  w.again();
  assert.equal(w.stats.of({}).total.turns, 1);
  w.again();
  w.turn('c', noon + 5, 1, million);
  assert.equal(w.stats.of({}).total.input, 2e6);

  w.store.endRun('c');
  w.store.rewind('c', w.store.olderRows('c', 1e9, 10).items.at(-1)!.itemId);
  w.store.beginRun('c', 'run-2');
  assert.equal(w.stats.of({}).total.turns, 2, 'it was paid for');
  // The end of the first of these two was never told.
  w.tell('c', noon + 9, { type: 'turn-began', turnId: 'lost' }, { type: 'used', ...million });
  w.turn('c', noon + 10, 1, million);
  assert.deepEqual([w.stats.of({}).total.turns, w.stats.of({}).total.input], [4, 4e6]);
  w.again();
  assert.equal(w.stats.of({}).total.turns, 4);
});

test('how far the meter rose, beside what we reckoned', (t) => {
  const w = world(t);
  w.chat('c');
  w.turn('c', noon, 1000, { cacheWritten: 1.6e6 });
  const read = (at: number, share: number, resetsAt: number) => w.store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt, blocked: false }], at);
  [[noon, 0.9, 1], [noon + 1, 0.94, 1], [noon + 2, 0.01, 2], [noon + 3, 0.03, 2]].forEach(([at, share, resets]) => read(at!, share!, resets!));
  const [meter, ...others] = w.stats.of({}).meters;
  assert.deepEqual(others, []);
  near(meter!.said, 0.07);
  near(meter!.reckoned, 0.01);
});

test('where the meter of the provider is, it is the number: what is reckoned from tokens is made as much smaller, in every table and for caps', (t) => {
  const w = world(t);
  w.chat('a'); w.chat('b');
  const ends = noon + day;
  // Reckoned: 200 % of this week in two chats, where the meter says 80; the week before 50, and it said 25.
  w.turn('a', noon - 2 * day, 1000, { cacheWritten: 240e6 });
  w.turn('b', noon - day, 1000, { cacheWritten: 80e6 });
  w.turn('a', noon - 9 * day, 1000, { cacheWritten: 80e6 });
  w.turn('a', noon - 20 * day, 1000, { cacheWritten: 16e6 });
  const says = (share: number, at: number, resetsAt: number) => w.store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt, blocked: false }], at);
  says(0.25, noon - 7 * day, ends - 7 * day);
  says(0.3, noon - 3 * day, ends);
  says(0.8, noon - 1000, ends + 40_000);
  const week = w.stats.of({ from: '2026-11-25', to: '2026-12-01' });
  near(week.total.share, 0.8);
  assert.deepEqual(week.days.map(({ day, share }) => [day, Number(share!.toFixed(3))]), [['2026-11-29', 0.6], ['2026-11-30', 0.2]]);
  assert.deepEqual(week.chats.map(({ chatId, share }) => [chatId, Number(share!.toFixed(3))]), [['a', 0.6], ['b', 0.2]]);
  for (const table of [week.agents, week.models, week.projects]) near(table[0]!.share, 0.8);
  near(week.own.share, 0.8);
  assert.ok(week.meters[0]!.reckoned <= 0.8 + 1e-9);
  near(w.stats.of({ from: '2026-11-18', to: '2026-11-24' }).total.share, 0.25);
  near(w.stats.of({ from: '2026-11-11', to: '2026-11-17' }).total.share, 0.05);
  // The efforts, too.
  near(w.stats.byEffort({ from: '2026-11-25', to: '2026-12-01' }).efforts.reduce((sum, { share }) => sum + share!, 0), 0.8);
  // For whoever stops or folds by a share it is the same one.
  near(flowOf(w.store, 'b', w.stats.scale)!.turns[0]!.share, 0.2);
  assert.deepEqual([w.stats.scale('claude', noon - day), w.stats.scale('claude', noon - 9 * day), w.stats.scale('nameless', noon)].map((one) => Number(one.toFixed(3))), [0.4, 0.5, 1]);
});

test('a meter that says more than was reckoned makes nothing larger, and one that has just begun leaves the last scale', (t) => {
  const w = world(t);
  w.chat('a');
  const says = (share: number, at: number, resetsAt: number) => w.store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt, blocked: false }], at);
  w.turn('a', noon - 8 * day, 1000, { cacheWritten: 80e6 });
  says(0.25, noon - 7 * day, noon - day);
  w.turn('a', noon - 1000, 500, { cacheWritten: 1.6e6 });
  says(0.01, noon, noon + 6 * day);
  near(w.stats.of({ from: '2026-12-01', to: '2026-12-01' }).total.share, 0.005);
  const other = world(t);
  other.chat('a');
  other.turn('a', noon - 1000, 500, { cacheWritten: 16e6 });
  other.store.planReadings.add('claude', [{ id: 'seven_day', share: 0.6, resetsAt: noon + day, blocked: false }], noon);
  near(other.stats.of({}).total.share, 0.1);
});

test('the meter counts from the word before the span, and a new window from its beginning', (t) => {
  const { store } = world(t);
  const [one, two] = [noon + day, noon + 8 * day];
  const says = (adapter: string, ...words: [at: number, share: number, resetsAt: number | null][]) =>
    words.forEach(([at, share, resetsAt]) => store.planReadings.add(adapter, [{ id: 'week', share, resetsAt, blocked: false }], at));
  const rose = (adapter: string, from = noon, to = noon + 30 * day) => store.stats.rose(adapter, 'week', from, to);

  says('a', [noon, 0.9, one], [noon + 12 * hour, 0.95, one], [noon + 2 * day, 0.12, two], [noon + 3 * day, 0.14, two]);
  near(rose('a'), 0.19);
  near(rose('a', noon + 2 * day + hour), 0.02);
  near(rose('a', noon + 4 * day), 0);
  // Two chats: the older one repeats its last word after the turn of the week, and the time of the turn wavers by a second.
  says('b', [noon, 0.9, one], [one + 1, 0.1, two], [one + 2, 0.9, one], [one + 3, 0.12, two + 1000], [one + 4, 0.11, two], [one + 5, 0.12, two + 1000]);
  near(rose('b'), 0.13);
  // The provider begins the week anew before its time, or only puts off its end.
  says('c', [noon, 0.5, one], [noon + 1, 0.02, two], [noon + 2, 0.03, two + day]);
  near(rose('c'), 0.03);
  says('d', [noon, 0.5, null], [noon + 1, 0.6, null], [noon + 2, 0.61, one], [noon + 3, 0.62, null]);
  near(rose('d'), 0.12);
});

test('5,000 chats and two years answer within a few statements, and none of them reads the chats', (t) => {
  const big = openStore(freshFile(t));
  t.after(() => big.close());
  big.settings.set('all', 'days-zone', 'UTC');
  fill(big);
  const stats = createStats({ store: big, now: () => noon });
  const texts: string[] = [];
  const { prepare } = DatabaseSync.prototype;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, text: string) {
    texts.push(text);
    return prepare.call(this, text);
  });
  const calls = [t.mock.method(StatementSync.prototype, 'all'), t.mock.method(StatementSync.prototype, 'get')];
  const { total, days, chats } = stats.of({ from: '2024-12-02', to: '2026-12-01' });
  const count = calls.reduce((sum, { mock }) => sum + mock.callCount(), 0);
  assert.deepEqual([total.turns, days.length, chats.length], [20_000, 730, 100]);
  t.diagnostic(`${count} statements`);
  // Two of them for the weeks the provider told of; each of those is one more.
  assert.ok(count <= 16, `${count} statements`);
  // The line of a chat looks whether something was said since it went back: in that chat only, and only when it did.
  const ofLine = /AND NOT EXISTS \(SELECT 1 FROM items WHERE chat_id = chats\.id AND [^()]*/;
  // And whether a turn began since a message was given: only while one is with the agent.
  const ofGiven = /state = 'given' AND how = 'send' AND NOT EXISTS \(\s*SELECT 1 FROM items [^()]*/;
  assert.deepEqual(texts.filter((text) => /\bitems\b/.test(text.replace(ofLine, '').replace(ofGiven, ''))), []);
});

function fill(store: Store): void {
  store.inOne(() => {
    for (let n = 0; n < 5000; n++) addChat(store, `c${n}`, { adapter: 'claude', model, parentChatId: n % 5 === 4 ? `c${n - 1}` : null });
    for (let n = 0; n < 20_000; n++) {
      const date = new Date(noon - (n % 730) * day).toISOString().slice(0, 10);
      store.stats.add({ day: date, chatId: `c${n % 5000}`, goalId: '', model, time: 1, input: 1, cacheRead: 1, cacheWritten: 1, output: 1, warm: 0, cold: 0, lost: 0, byKey: false });
    }
  });
}

test('what a key paid for is money and no share of the plan; without a known price nobody says one', (t) => {
  const w = world(t);
  w.chat('plan');
  w.chat('key');
  w.turn('plan', noon, 1000, million);
  w.turn('key', noon, 1000, { ...million, byKey: true });
  const { total, chats } = StatsSchema.parse(w.stats.of({}));
  near(total.share, 1e6 / 160e6);
  assert.deepEqual(total.byKey, { turns: 1, tokens: 1e6, price: 4 });
  assert.deepEqual(chats.map(({ chatId, share, byKey }) => [chatId, share !== null, byKey?.price ?? null]), [['plan', true, null], ['key', false, 4]]);
  w.turn('key', noon + 2000, 1000, { ...million, byKey: true, by: 'unheard-of' });
  assert.deepEqual(w.stats.of({}).total.byKey, { turns: 2, tokens: 2e6, price: null }, 'a part of a sum is not the sum');
  w.again();
  assert.equal(w.stats.of({}).total.byKey?.turns, 2);
});

test('a price the provider told counts for a model nobody here knows, in every table and after a restart; one that is told for a part only is none', (t) => {
  const w = world(t);
  w.chat('lead', { model: 'auto' });
  w.turn('lead', noon - day, 1000, { input: 100, output: 5, by: 'unheard-of', price: 0.25 });
  w.turn('lead', noon, 1000, { input: 100, output: 5, by: 'unheard-of', price: 0.5 });
  // Stopped before the first answer: nothing was used, and nothing is missing.
  w.turn('lead', noon + 2000, 1000, { output: 0 });
  const priceOf = (adapter?: string) => StatsSchema.parse(w.stats.of({ adapter })).total.price;
  near(priceOf(), 0.75);
  near(StatsSchema.parse(w.stats.of({ from: '2026-12-01', to: '2026-12-01' })).total.price, 0.5);
  near(ChatStatsSchema.parse(chatStatsOf(w.store, 'lead', w.stats.scale)).turns[0]!.price, 0.25);
  w.again();
  near(priceOf(), 0.75);
  w.turn('lead', noon + 4000, 1000, { input: 7, by: 'unheard-of' });
  const { total } = StatsSchema.parse(w.stats.of({ from: '2026-12-01', to: '2026-12-01' }));
  assert.deepEqual([total.price, total.unpriced], [0, 112], 'none of this model is in the sum, and the page says how many tokens are missing');
});

test('a plan ends at this pace on a day, or it is said why nobody knows', (t) => {
  const w = world(t);
  const says = (share: number, { at = noon, resetsAt = noon + 3 * day as number | null, blocked = false } = {}) => w.store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt, blocked }], at);
  const pace = () => StatsSchema.parse(w.stats.of({})).pace[0];
  assert.equal(pace(), undefined, 'nothing was ever said');
  says(0.8, { at: noon - 1000 });
  // Four days gone, four fifths used: the last fifth is gone in another.
  assert.deepEqual(pace(), { adapter: 'claude', endsAt: noon - 1000 + Math.round((0.2 / 0.8) * (4 * day - 1000)), why: null });
  says(0.4);
  assert.deepEqual(pace(), { adapter: 'claude', endsAt: null, why: 'lasts' });
  says(0, { at: noon + 1 });
  assert.equal(pace()!.why, 'unused');
  says(1, { at: noon + 2 });
  assert.equal(pace()!.why, 'full');
  says(0.3, { at: noon + 3, resetsAt: noon + 6.5 * day });
  assert.equal(pace()!.why, 'early');
  says(0.3, { at: noon + 4, resetsAt: null });
  assert.equal(pace()!.why, 'no-end');
});
test('a number of a day ago says nothing of the pace', (t) => {
  const w = world(t);
  w.store.planReadings.add('claude', [{ id: 'seven_day', share: 0.5, resetsAt: noon + day, blocked: false }], noon - 1.5 * day);
  assert.equal(w.stats.of({}).pace[0]!.why, 'old');
});

test('one agent alone, by days or by a period of its meter: the tables of all agents come to that of everything', (t) => {
  const w = world(t);
  const [begins, ends] = [Date.UTC(2026, 10, 25), Date.UTC(2026, 11, 2)];
  w.chat('a'); w.chat('fox', { parentChatId: 'a', adapter: 'codex', model: 'gpt-6' }); w.chat('b', { adapter: 'codex', model: 'gpt-6' });
  w.store.goals.add({ id: 'g', projectId: 'p', leadChatId: 'a', title: 'G', wish: '', state: 'working', round: 1, question: null, capShare: null, usedShare: null, land: { how: 'commit', into: null, after: null }, folder: '/w', branch: null, base: null, cutFrom: null, createdAt: begins + day, changedAt: 1, endedAt: null });
  w.store.goalChats.add({ goalId: 'g', chatId: 'a', round: 1, role: 'maker' });
  w.turn('a', begins - 60_000, 59_000, million);
  w.turn('a', begins, hour, { cacheWritten: 240e6 });
  w.turn('a', noon - day, hour, { output: 1e6, byKey: true });
  w.turn('fox', noon - day, 2 * hour, { input: 5, by: 'gpt-6' });
  w.turn('b', noon - 2000, 1000, { input: 7, by: 'gpt-6' });
  for (const [adapter, meter, share] of [['claude', 'seven_day', 0.6], ['codex', '7d', 0.1]] as const) w.store.planReadings.add(adapter, [{ id: meter, share, resetsAt: ends, blocked: false }], noon);

  const days = { from: '2026-11-25', to: '2026-12-01' };
  const all = w.stats.of(days);
  const tables = { days: ['claude', 'codex'].map((adapter) => ({ ...days, adapter })), periods: [{ adapter: 'claude', meter: 'seven_day', begins }, { adapter: 'codex', meter: '7d', begins }] };
  for (const [name, wishes] of Object.entries(tables)) {
    const each = wishes.map((wish) => w.stats.of(wish));
    for (const what of ['turns', 'time', 'input', 'cacheWritten', 'output', 'price', 'share'] as const) near(each.reduce((sum, { total }) => sum + (total[what] ?? 0), 0), all.total[what]!);
    for (const table of ['projects', 'chats', 'models'] as const) assert.equal(each.flatMap((one) => one[table] as { turns: number }[]).reduce((sum, { turns }) => sum + turns, 0), 4, `${name} ${table}`);
    assert.deepEqual(each.map(({ goals: [goal] }) => [goal!.goalId, goal!.turns]), [['g', 1], ['g', 1]], name);
    assert.deepEqual([each[1]!.own.turns, each[1]!.helpers.turns, each[0]!.total.byKey?.turns], [1, 1, 1]);
    near(each[0]!.total.share, 0.6);
    assert.equal(wishes.flatMap((wish) => w.stats.byEffort(wish).efforts).reduce((sum, { turns }) => sum + turns, 0), 4);
  }
});

test('names are looked for in all that used something, not only in the hundred that used most', (t) => {
  const w = world(t);
  fill(w.store);
  w.chat('small', { title: 'Measure the café ring' });
  w.turn('small', noon, 1, { input: 1 });
  const all = { from: '2024-12-02', to: '2026-12-01' };
  assert.equal(w.stats.of(all).chats.some(({ chatId }) => chatId === 'small'), false);
  const { chats, projects, total } = w.stats.of({ ...all, find: 'cafe ring' });
  assert.deepEqual([chats.map(({ chatId }) => chatId), projects, total.turns], [['small'], [], 20_001]);
});

test('prices are told by the exact model: a newer or unknown one has none', () => {
  assert.equal(costOf(million, 'claude-opus-5-6'), 4);
  assert.equal(costOf(million, 'claude-opus-5'), 5);
  assert.equal(costOf(million, 'us.anthropic.claude-opus-5-20260101-v1'), 5);
  for (const name of ['claude-opus-5-7', 'claude-opus-55', 'gpt-6', '']) assert.equal(costOf(million, name), null, name);
});

test('a flow: turns, acts and helpers on one line of time, each with its cost, and its route', async (t) => {
  const w = world(t);
  w.chat('c');
  w.chat('fox', { parentChatId: 'c', createdAt: noon + 20 });
  w.tell('c', noon, { type: 'turn-began', turnId: 't' }, { type: 'act', itemId: 'a', act: { kind: 'run', command: 'npm test' }, state: 'running' });
  w.tell('c', noon + 10, { type: 'act', itemId: 'a', act: { kind: 'run', command: 'npm test' }, state: 'ok', output: { text: 'x'.repeat(60_000) } });
  w.tell('c', noon + 11, { type: 'act', itemId: 'b', act: { kind: 'change', files: [{ path: 'a.ts', how: 'edit' }] }, state: 'ok' }, { type: 'used', ...million, model });
  w.tell('c', noon + 11, { type: 'act', itemId: 'd', act: { kind: 'change', files: [{ path: 'a.ts', how: 'edit' }, { path: 'b.ts', how: 'new' }] }, state: 'ok' });
  w.turn('fox', noon + 20, 30, { output: 1e6 });
  const running = FlowSchema.parse(flowOf(w.store, 'c', w.stats.scale));
  assert.deepEqual(running.turns.map(({ chatId, from, to, tokens, price }) => [chatId, from, to, tokens, price]), [['c', noon, null, 1e6, 4], ['fox', noon + 20, noon + 50, 1e6, 20]]);
  assert.deepEqual(running.acts.map(({ kind, text, files, state, from, to }) => [kind, text, files, state, from, to]), [
    ['run', 'npm test', undefined, 'ok', noon, noon + 10], ['change', '/w/a.ts', undefined, 'ok', noon + 11, noon + 11], ['change', '/w/a.ts', ['/w/a.ts', '/w/b.ts'], 'ok', noon + 11, noon + 11],
  ]);
  assert.deepEqual(running.chats.map(({ chatId, parentChatId, from }) => [chatId, parentChatId, from]), [['c', null, w.store.chats.get('c')!.createdAt], ['fox', 'c', noon + 20]]);
  assert.ok(JSON.stringify(running).length < 3000, 'without what was printed');

  // Whoever looks on hears only of what is new, and of an act again when it ends; what was taken back makes them begin anew.
  assert.deepEqual([running.whole, flowOf(w.store, 'c', w.stats.scale, running.next!)!.acts], [true, []]);
  w.tell('c', noon + 12, { type: 'act', itemId: 'e', act: { kind: 'change', files: [{ path: 'c.ts', how: 'edit', added: 3, removed: 1 }] }, state: 'running' });
  w.tell('fox', noon + 51, { type: 'words', itemId: 'end', who: 'agent', full: '\nNothing *wrong*\nat all' });
  const more = flowOf(w.store, 'c', w.stats.scale, running.next!)!;
  assert.deepEqual([more.whole, more.acts.map(({ id, to, added, removed }) => [id, to, added, removed]), more.chats.map(({ said }) => said)], [false, [['e', null, 3, 1]], [null, 'Nothing *wrong* at all']]);
  w.tell('c', noon + 13, { type: 'act', itemId: 'e', act: { kind: 'change', files: [{ path: 'c.ts', how: 'edit', added: 3, removed: 1 }] }, state: 'ok' });
  assert.deepEqual(flowOf(w.store, 'c', w.stats.scale, more.next!)!.acts.map(({ id, to }) => [id, to]), [['e', noon + 13]]);
  assert.equal(flowOf(w.store, 'c', w.stats.scale, more.next!.replace('c.0.', 'c.9.'))!.whole, true);
  w.tell('c', noon + 60, { type: 'turn-over', turnId: 't', how: 'done' });

  const house = await openHouse({ more: () => ({ routes: statsRoutes(w.stats, w.store) }) });
  t.after(() => house.close());
  const { token } = await house.pair();
  const get = async (where: string) => (await house.ask(where, { token })).status;
  assert.deepEqual([await get('/api/chats/c/flow'), await get('/api/chats/x/flow'), await get('/api/stats?from=2026-12-01'), await get('/api/stats?from=yesterday')], [200, 404, 200, 400]);
  assert.equal((await house.ask('/api/stats/zone', { method: 'POST', token, body: { zone: 'Asia/Ho_Chi_Minh' } })).body.zone, 'Asia/Ho_Chi_Minh');
});

test('a flow says what was asked in each turn, in one line', (t) => {
  const w = world(t);
  w.chat('c');
  const asks = (itemId: string, full: string): AgentEvent => ({ type: 'words', itemId, who: 'person', full });
  w.tell('c', noon, { type: 'turn-began', turnId: 'one' }, asks('m1', '\n  Measure the fire ring again\nthen fix it'), asks('m2', 'And quickly'), { type: 'turn-over', turnId: 'one', how: 'done' });
  w.tell('c', noon + 1, asks('m3', 'Before its turn'), { type: 'turn-began', turnId: 'two' }, { type: 'turn-over', turnId: 'two', how: 'done' }, { type: 'turn-began', turnId: 'three' }, { type: 'turn-over', turnId: 'three', how: 'done' });
  assert.deepEqual(FlowSchema.parse(flowOf(w.store, 'c', w.stats.scale)).turns.map(({ asked }) => asked), ['Measure the fire ring again', 'Before its turn', null]);
});

test('a turn that the app began says so, with all that it told the agent', (t) => {
  const w = world(t);
  w.chat('c');
  const text = `The person wants you to go on with the goal "x". ${'Show more. '.repeat(100)}`;
  w.store.outbox.add('c', { id: 'm1', text, files: [], from: 'app' }, 1);
  w.tell('c', noon, { type: 'turn-began', turnId: 'one' }, { type: 'words', itemId: 'm1', who: 'person', full: text }, { type: 'turn-over', turnId: 'one', how: 'done' });
  assert.deepEqual(FlowSchema.parse(flowOf(w.store, 'c', w.stats.scale)).turns.map(({ asked, byApp }) => [asked, byApp]), [[text, true]]);
});

test('the flow of a goal: the turns of its makers and readers while it was open, and their helpers', (t) => {
  const w = world(t);
  w.chat('lead');
  w.chat('reads', { parentChatId: 'lead', title: 'Reads it' });
  w.chat('helps', { parentChatId: 'lead' });
  w.chat('else');
  w.turn('lead', noon - 100, 10, million);
  w.store.goals.add({ id: 'g', projectId: 'p', leadChatId: 'lead', title: 'G', wish: '', state: 'done', round: 1, question: null, capShare: null, usedShare: null, land: { how: 'commit', into: null, after: null }, folder: '/w', branch: null, base: null, cutFrom: null, createdAt: noon, changedAt: 1, endedAt: noon + 1000 });
  w.store.goalChats.add({ goalId: 'g', chatId: 'lead', round: 1, role: 'maker' });
  w.store.goalChats.add({ goalId: 'g', chatId: 'reads', round: 1, role: 'reader' });
  w.turn('lead', noon + 10, 10, million);
  w.tell('reads', noon + 30, { type: 'turn-began', turnId: 'r' }, { type: 'act', itemId: 'a', act: { kind: 'read', path: '/a.ts' }, state: 'ok' }, { type: 'turn-over', turnId: 'r', how: 'done' });
  w.turn('helps', noon + 40, 10, million);
  w.turn('else', noon + 50, 10, million);
  w.turn('lead', noon + 5000, 10, million);
  const flow = FlowSchema.parse(flowOfGoal(w.store, 'g', w.stats.scale));
  assert.deepEqual(flow.turns.map(({ chatId, from }) => [chatId, from - noon]), [['lead', 10], ['reads', 30], ['helps', 40]]);
  assert.deepEqual(flow.chats.map(({ chatId, role }) => [chatId, role]), [['lead', 'maker'], ['reads', 'reader'], ['helps', null]]);
  assert.deepEqual(flow.acts.map(({ chatId, id }) => [chatId, id]), [['reads', 'a']]);
  assert.equal(flowOfGoal(w.store, 'nobody', w.stats.scale), null);
});

test('in a real core: turns are added up as they end, also those that end while there is none', async (t) => {
  const used: AgentEvent = { type: 'used', input: 7, cacheRead: 0, cacheWritten: 0, output: 0 };
  const go = `${freshFile(t)}.go`;
  const world = await openWorld(t, { count: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, used, { step: 'go', file: go }, { type: 'turn-over', turnId: 't{n}', how: 'done' }] });
  const first = await world.begin('hello');
  await world.turns(first, 1);
  assert.equal(world.core.stats.of({}).total.turns, 1);
  const second = await world.begin('count');
  await until('it counts', () => world.of(second, 'turn')[0]?.body.used.input === 7);
  await world.restart(() => writeFileSync(go, ''));
  await world.turns(second, 1);
  const { total } = world.core.stats.of({});
  assert.deepEqual([total.turns, total.input], [2, 7]);
});

test('what an effort usually takes: the middle of the person\'s own turns with it, from ten on, for this model alone', (t) => {
  const { store, stats, chat, turn } = world(t);
  const of = (id: string, effort: string | null, part = {}) => chat(id, { options: { model, effort, permission: 'ask', fast: false }, ...part });
  of('high1', 'high');
  of('low1', 'low');
  of('own1', null);
  for (let at = 0; at < 10; at++) turn('high1', noon - (at + 2) * hour, 1000, { input: (at + 1) * 100_000 });
  for (let at = 0; at < 9; at++) turn('low1', noon - (at + 2) * hour, 1000, { input: 1e6 });
  for (let at = 0; at < 11; at++) turn('own1', noon - (at + 2) * hour, 1000, { output: 100 });
  // Neither a helper's nor another model's, nor what is long ago.
  of('helper1', 'low', { parentChatId: 'high1' });
  turn('helper1', noon - hour, 1000, { input: 1e6 });
  turn('low1', noon - hour, 1000, { input: 1e6, by: 'claude-sonnet-5-6' });
  turn('low1', noon - 100 * day, 1000, { input: 1e6 });
  const asked = { adapter: 'claude', models: [model, 'opus'] };
  const { efforts } = stats.efforts(asked);
  assert.deepEqual(efforts.map(({ effort, turns, tokens }) => [effort, turns, tokens]).toSorted(), [['high', 10, 550_000], [null, 11, 100]].toSorted());
  near(efforts.find(({ effort }) => effort === 'high')!.share, 550_000 / 160_000_000);
  assert.deepEqual([stats.efforts({ adapter: 'codex', models: [] }).efforts, stats.efforts({ adapter: 'claude', models: [] }).efforts], [[], []]);
  // Each turn keeps the effort it had.
  store.chats.change('high1', { options: { model, effort: 'low', permission: 'ask', fast: false } });
  turn('high1', noon - hour, 1000, { input: 7e6 });
  assert.deepEqual(stats.efforts(asked).efforts.map(({ effort, turns }) => [effort, turns]).toSorted(), [['high', 10], ['low', 10], [null, 11]].toSorted());
});

test('a flow says who answered an agent and what, but nothing that was secret', (t) => {
  const w = world(t);
  w.chat('c');
  const question = (id: string, secret = false) => ({ kind: 'question' as const, questions: [{ id, text: 'Which?', options: [{ id: 'a', label: 'By pier' }], many: false, free: true, ...(secret && { secret }) }] });
  const asks = { q: question('q'), s: question('s', true), p: { kind: 'permission' as const, act: { kind: 'run' as const, command: 'ls' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' as const }] }, own: question('own'), open: question('open') };
  w.tell('c', noon, { type: 'turn-began', turnId: 't' }, ...Object.entries(asks).map(([askId, ask]): AgentEvent => ({ type: 'ask', askId, ask })));
  const reply = (id: string, text: string) => ({ kind: 'replies' as const, replies: { [id]: { options: ['a'], text } } });
  w.store.asks.answer('c', 'q', reply('q', 'once'), 'a phone', noon + 5);
  w.store.asks.answer('c', 's', reply('s', 'hunter2'), 'a phone', noon + 5);
  w.store.asks.answer('c', 'p', { kind: 'choice', choiceId: 'yes' }, 'CinderTrack', noon + 5);
  w.store.asks.answer('c', 'own', reply('own', ''), 'the agent of "Lead"', noon + 5);
  const said = Object.fromEntries(FlowSchema.parse(flowOf(w.store, 'c', w.stats.scale)).asks.map(({ id, by, allows, said }) => [id, [by, allows ?? said ?? null]]));
  assert.deepEqual(said, { q: ['person', 'By pier, once'], s: ['person', null], p: ['app', true], own: ['agent', 'By pier'], open: [null, null] });
});

test('the numbers of one chat are those of the page and of its flow: with its helpers, each turn in a line', (t) => {
  const w = world(t);
  w.chat('lead', { title: 'Lead' });
  w.chat('fox', { parentChatId: 'lead', title: 'fox' });
  w.chat('deep', { parentChatId: 'fox', title: 'deep' });
  w.chat('else');
  // Of two weeks the provider's word makes one half as much and leaves the other.
  const says = (share: number, at: number, resetsAt: number) => w.store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt, blocked: false }], at);
  w.turn('lead', noon - 9 * day, 1000, { cacheWritten: 80e6 });
  says(0.25, noon - 8 * day, noon - 7 * day + 1);
  w.turn('lead', noon - day, 2000, { output: 1e6 });
  w.turn('fox', noon - day + 10, 3000, { cacheWritten: 2e6 });
  w.turn('deep', noon - day + 20, 4000, { input: 5, by: 'unheard-of' });
  w.turn('else', noon - day, 1000, million);
  const said = ChatStatsSchema.parse(chatStatsOf(w.store, 'lead', w.stats.scale));
  const page = w.stats.of({}).chats.find(({ chatId }) => chatId === 'lead')!;
  const flow = flowOf(w.store, 'lead', w.stats.scale)!;
  const tokens = (one: { input: number; cacheRead: number; cacheWritten: number; output: number }) => one.input + one.cacheRead + one.cacheWritten + one.output;
  assert.deepEqual([said.total.turns, tokens(said.total), said.total.time], [page.turns, tokens(page), page.time]);
  assert.equal(tokens(said.total), flow.turns.reduce((sum, turn) => sum + turn.tokens, 0));
  assert.equal(tokens(said.total), said.turns.reduce((sum, turn) => sum + turn.tokens, 0));
  near(said.total.share, page.share!);
  near(said.total.share, said.turns.reduce((sum, { share }) => sum + (share ?? 0), 0));
  near(said.total.share, flow.turns.reduce((sum, { share }) => sum + (share ?? 0), 0));
  assert.deepEqual([said.own.turns, said.helpers.turns, page.helpers], [2, 2, 2]);
  assert.deepEqual(said.turns.map(({ helper, time, price }) => [helper, time, price === null]), [[null, 1000, false], [null, 2000, false], ['fox', 3000, false], ['deep', 4000, true]]);
  assert.deepEqual(said.takenBack, { turns: 0, tokens: 0 });
  assert.deepEqual([said.context, said.folds, said.turns.map(({ context }) => context)], [null, [], [undefined, undefined, undefined, undefined]], 'nobody said how full it is');
  const room = { used: 900, size: 1000, parts: [{ kind: 'system' as const, tokens: 30 }], foldsAt: 950 };
  w.tell('lead', noon - 100, { type: 'turn-began', turnId: 'full' }, { type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, context: room }, { type: 'turn-over', turnId: 'full', how: 'done' }, { type: 'folded', itemId: 'f', reason: 'person' });
  const full = ChatStatsSchema.parse(chatStatsOf(w.store, 'lead', w.stats.scale));
  assert.deepEqual([full.context, full.folds.map(({ reason }) => reason), full.turns.find(({ id }) => id === 'full')!.context], [{ used: 900, size: 1000 }, ['person'], 900]);
  // One that still runs counts here as in the flow; on the page once it is over.
  w.tell('lead', noon, { type: 'turn-began', turnId: 'now' }, { type: 'used', ...million, model });
  const now = chatStatsOf(w.store, 'lead', w.stats.scale)!;
  assert.deepEqual([now.total.turns, tokens(now.total) - tokens(said.total), now.takenBack.turns], [6, 1e6, 0]);
  assert.equal(tokens(now.total), flowOf(w.store, 'lead', w.stats.scale)!.turns.reduce((sum, turn) => sum + turn.tokens, 0));
  assert.equal(chatStatsOf(w.store, 'nobody', w.stats.scale), null);
});

test('what was taken back was paid for: it stays in the sum of a chat, and is told apart from its turns', (t) => {
  const w = world(t);
  w.chat('c');
  w.turn('c', noon, 1000, million);
  w.turn('c', noon + 2000, 1000, { input: 7 });
  w.store.endRun('c');
  w.store.rewind('c', w.store.olderRows('c', 1e9, 10).items.at(-1)!.itemId);
  const said = chatStatsOf(w.store, 'c', w.stats.scale)!;
  assert.deepEqual([said.total.turns, said.turns.length, said.takenBack], [2, 1, { turns: 1, tokens: 7 }]);
});

test('a time is told beside as many days before it, and what was done on each of the last days', (t) => {
  const w = world(t);
  w.chat('a'); w.chat('b');
  w.turn('a', noon, hour, million);
  w.turn('a', noon - day, hour, million);
  w.turn('a', noon - 2 * day, 3 * hour, million);
  w.turn('b', noon - 3 * day, hour, million);
  w.turn('b', noon - 4 * day, hour, million);
  const { before, chatCount } = w.stats.of({ from: '2026-11-30', to: '2026-12-01' });
  assert.deepEqual([chatCount, before!.days, before!.chatCount, before!.time], [1, 2, 2, 4 * hour]);
  // A week that has only begun is told beside as many days as it has.
  assert.equal(w.stats.of({ from: '2026-11-30', to: '2026-12-06' }).before!.days, 2);
  const said = ActivitySchema.parse(activityOf(w.store, noon, null));
  assert.deepEqual([said.from, said.to, said.days.length, said.days.at(-1)], ['2026-09-09', '2026-12-01', 5, { day: '2026-12-01', time: hour, turns: 1 }]);
});

test('each turn of a chat says what was asked, in which message, and what it did to the files, without the lines themselves', (t) => {
  const w = world(t);
  w.chat('a');
  w.tell('a', noon, { type: 'turn-began', turnId: 't1' });
  w.tell('a', noon, { type: 'words', itemId: 'm1', who: 'person', full: 'A clock\nwith hands' });
  w.tell('a', noon + 1000,
    { type: 'act', itemId: 'x1', act: { kind: 'change', files: [{ path: 'clock.ts', how: 'new', added: 12, removed: 0, diff: '+secret' }] }, state: 'ok' },
    { type: 'act', itemId: 'x2', act: { kind: 'change', files: [{ path: 'no.ts', how: 'edit', added: 1, removed: 0 }] }, state: 'failed' },
    { type: 'turn-over', turnId: 't1', how: 'done' });
  const { turns } = TurnsSchema.parse(turnsOf(w.store, 'a'));
  assert.deepEqual(turns, [{ id: 't1', itemId: 'm1', asked: 'A clock', at: noon, to: noon + 1000, how: 'done', changes: [{ path: '/w/clock.ts', how: 'new', added: 12, removed: 0 }] }]);
  assert.equal(turnsOf(w.store, 'nobody'), null);
});

test('a message written before its turn began is of the next one that came, also where the clock was set back between two', (t) => {
  const w = world(t);
  w.chat('a');
  for (const [n, at] of [[1, noon], [2, noon - hour], [3, noon + hour]] as const) {
    w.tell('a', at, { type: 'words', itemId: `m${n}`, who: 'person', full: `Ask ${n}` });
    w.tell('a', at, { type: 'turn-began', turnId: `t${n}` }, { type: 'turn-over', turnId: `t${n}`, how: 'done' });
  }
  assert.deepEqual(turnsOf(w.store, 'a')!.turns.map(({ id, itemId, asked }) => [id, itemId, asked]), [['t2', 'm2', 'Ask 2'], ['t1', 'm1', 'Ask 1'], ['t3', 'm3', 'Ask 3']]);
});
