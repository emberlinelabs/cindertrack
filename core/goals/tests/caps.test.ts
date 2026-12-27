import assert from 'node:assert/strict';
import { StatementSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { world } from './help.ts';

const percent = { input: 0, cacheRead: 0, cacheWritten: 1_600_000, output: 0 };
const usedEvent = { type: 'used', input: 0, cacheRead: 0, cacheWritten: 1_600_000, output: 0 } as const;

test('at the cap the chats of the goal are paused after their act, and the goal asks with the next step up', async (t) => {
  const { goals, settings, addChat, turns, open, row, paused, sent } = world(t);
  settings.change('p', { caps: { goal: 0.02, chat: null } });
  const { id } = await open();
  addChat('helper', 'free', 'maker');
  addChat('stranger');
  const turn = (chatId: string, from: number, to: number | null) => turns.push({ chatId, adapter: 'claude', model: null, from, to, used: percent });
  turn('maker', 2_000_000, null);
  turn('stranger', 2_000_000, null);
  await goals.heard('maker', usedEvent);
  assert.deepEqual([row(id).state, row(id).usedShare], ['working', 0.01]);
  turn('helper', 2_000_001, null);
  await goals.heard('helper', usedEvent);
  assert.equal(row(id).state, 'needs-you');
  assert.deepEqual(paused, ['maker after-act', 'helper after-act']);
  const { text, options } = row(id).question!;
  assert.match(text, /Use more.*3%/);

  goals.answer(id, options[1]!);
  assert.equal(row(id).state, 'needs-you', 'no leaves it stopped');
  assert.deepEqual(sent, []);
  await goals.heard('maker', usedEvent);
  assert.equal(paused.length, 4, 'it goes on only after a yes');

  goals.answer(id, options[0]!);
  assert.deepEqual([row(id).state, row(id).capShare], ['working', 0.03]);
  assert.equal(sent.length, 1);
  await goals.heard('maker', usedEvent);
  assert.equal(row(id).state, 'working');
});

test('a cap counts no more than the meter of the provider bears out: work is not stopped too early', async (t) => {
  // Reckoned 3.7 times too high: 298 % where the meter says 81.
  const { goals, settings, turns, open, row, paused } = world(t, { scale: () => 0.81 / 2.98 });
  settings.change('p', { caps: { goal: 0.02, chat: 0.02 } });
  const { id } = await open();
  const turn = (from: number) => turns.push({ chatId: 'maker', adapter: 'claude', model: null, from, to: null, used: percent });
  for (let n = 0; n < 7; n++) turn(2_000_000 + n);
  await goals.heard('maker', usedEvent);
  assert.deepEqual([row(id).state, Number(row(id).usedShare!.toFixed(4)), paused], ['working', 0.019, []]);
  turn(2_000_007);
  await goals.heard('maker', usedEvent);
  assert.equal(row(id).state, 'needs-you');
});

test('the cap of a chat holds for all its goals and helpers together, and one yes lets all go on', async (t) => {
  const { goals, settings, turns, open, row } = world(t);
  settings.change('p', { caps: { goal: null, chat: 0.02 } });
  const [first, second] = [(await open()).id, (await open()).id];
  turns.push(
    { chatId: 'maker', adapter: 'claude', model: null, from: 5, to: 10, used: percent },
    { chatId: 'maker', adapter: 'claude', model: null, from: 2_000_000, to: null, used: percent },
  );
  await goals.heard('maker', usedEvent);
  assert.deepEqual([row(first).state, row(second).state], ['needs-you', 'needs-you']);
  assert.equal(row(first).usedShare, 0.01, 'what was used before it is not the goal\'s');
  goals.answer(first, row(first).question!.options[0]!);
  assert.deepEqual([row(first).state, row(second).state], ['working', 'working']);
  await goals.heard('maker', usedEvent);
  assert.equal(row(first).state, 'working', 'the chat has its new cap');
});

test('an agent without a meter is not stopped by a share: its tokens are counted', async (t) => {
  const { goals, settings, turns, open, row } = world(t, { adapter: 'nameless' });
  settings.change('p', { caps: { goal: 0.001, chat: 0.001 } });
  const { id } = await open();
  turns.push({ chatId: 'maker', adapter: 'nameless', model: null, from: 2_000_000, to: null, used: percent });
  await goals.heard('maker', usedEvent);
  assert.deepEqual([row(id).state, row(id).usedShare], ['working', null]);
  assert.deepEqual(goals.spentOn(id), { share: null, tokens: 1_600_000 });
});

test('readings of the week\'s meter are kept and believed', async (t) => {
  const { goals, turns, open, row, clock } = world(t);
  const { id } = await open();
  const limits = (share: number) => goals.heard('maker', { type: 'limits', limits: [
    { id: 'five_hour', share: 0.9, resetsAt: 1, blocked: false },
    { id: 'seven_day', share, resetsAt: 9e9, blocked: false },
  ] });
  await limits(0.1);
  turns.push({ chatId: 'maker', adapter: 'claude', model: null, from: clock.now, to: clock.now + 5, used: percent });
  clock.now += 10;
  await limits(0.15);
  assert.ok(Math.abs(row(id).usedShare! - 0.05) < 1e-9);
});

/** What one event of the maker asks of the store, in a world with so many other chats, some of them with goals of their own. */
async function costOfEvent(t: TestContext, { chats, goals: count }: { chats: number; goals: number }) {
  const { goals, settings, store, addChat, row } = world(t, { ownTurns: false });
  settings.change('p', { caps: { goal: 0.5, chat: 0.5 } });
  const work = (chatId: string, events: AgentEvent[]) => {
    store.beginRun(chatId, chatId);
    store.foldEvents(chatId, 0, events.map((event, at) => ({ seq: at + 1, at: 1_100_000 + at, event })));
  };
  const turn: AgentEvent[] = [{ type: 'turn-began', turnId: 't' }, usedEvent];
  store.inOne(() => {
    for (let n = 0; n < chats; n++) {
      addChat(`other ${n}`, 'free', n % 3 ? null : 'other 0');
      work(`other ${n}`, [...turn, { type: 'turn-over', turnId: 't', how: 'done' }]);
    }
  });
  for (let n = 0; n < count; n++) await goals.open({ chatId: `other ${n}`, title: 'G', wish: 'W' });
  const { id } = await goals.open({ chatId: 'maker', title: 'G', wish: 'W' });
  addChat('helper', 'free', 'maker');
  work('helper', turn);
  await goals.heard('helper', usedEvent);
  let asked = 0;
  const mocks = (['all', 'get', 'run'] as const).map((name) => {
    const real = StatementSync.prototype[name] as (...values: unknown[]) => unknown;
    return t.mock.method(StatementSync.prototype, name, function (this: StatementSync, ...values: unknown[]) {
      asked++;
      const answer = real.apply(this, values);
      if (Array.isArray(answer)) asked += answer.length;
      return answer;
    } as never);
  });
  for (const event of [usedEvent, { type: 'limits', limits: [] }] as AgentEvent[]) await goals.heard('helper', event);
  for (const mock of mocks) mock.mock.restore();
  assert.equal(row(id).usedShare, 0.01);
  return asked;
}

test('an event costs the same beside a thousand chats and fifty goals: statements and rows are counted', async (t) => {
  const alone = await costOfEvent(t, { chats: 0, goals: 0 });
  assert.equal(await costOfEvent(t, { chats: 1000, goals: 50 }), alone);
  assert.ok(alone < 60, `${alone} is much`);
});
