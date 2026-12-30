// A chat at rest is folded just before its cache goes cold: once for each rest, quietly, and never when it is too late.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { openStore } from '../../store/open.ts';
import { endRunners, handClock, openWorld, until, type World } from './world.ts';

const minute = 60_000;
const hour = 60 * minute;
const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const used = (tokens: number, cacheMs = hour): AgentEvent => ({ type: 'used', input: 1, cacheRead: tokens, cacheWritten: 1, output: 1, cacheMs, context: { used: tokens, size: 1_000_000 } });
const says = (text: string): AgentEvent => ({ type: 'words', itemId: 'w{n}', who: 'agent', full: text });
/** As an agent folds: a turn of its own that nobody wrote anything for. */
const folds: Step[] = [
  { step: 'await', command: 'fold' },
  { type: 'turn-began', turnId: 'f{n}' }, { type: 'folded', itemId: 'fold{n}', reason: 'person' }, used(30_000), { type: 'turn-over', turnId: 'f{n}', how: 'done' },
];
const large: Script = { '*': [began, { step: 'person' }, says('done'), used(250_000), over, ...folds] };

async function begin(t: TestContext, script: Script = large) {
  const hand = handClock();
  const w = await openWorld(t, script, { clock: hand.clock });
  // It is off for a new person, and the limit stands higher than these chats are large.
  w.store.settings.set('all', 'fold-early', true);
  w.store.settings.set('all', 'fold-from', 200_000);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.act({ type: 'seen', chatId });
  const pass = (ms: number) => { hand.put(ms); hand.ring(); };
  return { w, chatId, pass, hand };
}
const isOrdered = (w: World, chatId: string) => w.store.outbox.toTell(chatId).some(({ command }) => command.type === 'fold') || w.chat(chatId).foldsEarly;
const foldedIn = (w: World, chatId: string) => w.of(chatId, 'folded').map(({ body }) => body.reason);

test('a large chat at rest is folded some minutes before its cache goes cold, in a turn that is no news, and once for this rest', async (t) => {
  const { w, chatId, pass } = await begin(t);
  const before = w.line(chatId);
  pass(50 * minute);
  assert.equal(isOrdered(w, chatId), false, 'ten minutes before it is too early');
  pass(7 * minute);
  await w.turns(chatId, 2);
  assert.deepEqual(foldedIn(w, chatId), ['early']);
  const after = w.line(chatId);
  assert.deepEqual([after.unread, after.changedAt, after.state, after.context!.used], [false, before.changedAt, 'resting', 30_000]);
  assert.equal(w.of(chatId, 'turn')[1]!.body.folds, true);
  assert.equal(w.chat(chatId).foldsEarly, false);
  // Its runner says that it has the order beside the turn, and may do so later.
  await until('the order is crossed off', () => !isOrdered(w, chatId));
  // It is as large as before, whatever the agent did: nobody has written, so it is not done again.
  w.store.chats.change(chatId, { context: { used: 250_000, size: 1_000_000 }, warmUntil: before.warmUntil! + hour });
  pass(hour);
  assert.equal(isOrdered(w, chatId), false);
  await w.send(chatId, 'two');
  await w.turns(chatId, 3);
  assert.deepEqual([w.line(chatId).unread, w.of(chatId, 'turn')[2]!.body.folds], [true, undefined], 'the next one is a turn like others');
});

test('for who never switched it on nothing is folded early', async (t) => {
  const { w, chatId, pass } = await begin(t);
  w.store.settings.set('all', 'fold-early', null);
  pass(57 * minute);
  await new Promise(setImmediate);
  assert.equal(isOrdered(w, chatId), false);
});

test('what it is told to keep reaches the agent, by hand too', async (t) => {
  const { w, chatId } = await begin(t, { '*': [began, { step: 'person' }, used(250_000), over, { step: 'await', command: 'fold' }, { type: 'turn-began', turnId: 'f{n}' }, { step: 'echo' }, { type: 'turn-over', turnId: 'f{n}', how: 'done' }] });
  await w.act({ type: 'fold', chatId });
  await w.turns(chatId, 2);
  assert.match(w.said(chatId).at(-1)!, /what the person asked for and decided/);
  assert.equal(w.of(chatId, 'turn')[1]!.body.folds, undefined, 'what the person asked for is news');
});

test('not a small one, nor one that is asked, archived, switched off here or for all', async (t) => {
  const { w, chatId, pass, hand } = await begin(t);
  const at = () => w.store.chats.warmAndLarge(hand.clock.now(), 200_000).map(({ id }) => id);
  assert.deepEqual(at(), [chatId]);
  assert.deepEqual(w.store.chats.warmAndLarge(hand.clock.now(), 250_000), []);
  await w.act({ type: 'archive', chatId, archived: true });
  assert.deepEqual(at(), []);
  await w.act({ type: 'archive', chatId, archived: false });
  await w.act({ type: 'fold-early', chatId, on: false });
  assert.deepEqual([at(), w.line(chatId).keepsWhole], [[], true]);
  await w.act({ type: 'fold-early', chatId, on: true });
  w.store.chats.change(chatId, { background: [{ id: 'b', kind: 'command', title: 'x', since: 1, canStop: true }] });
  assert.deepEqual(at(), []);
  w.store.chats.change(chatId, { background: [] });
  assert.deepEqual(at(), [chatId]);
  w.store.settings.set('all', 'fold-early', false);
  pass(57 * minute);
  await new Promise(setImmediate);
  assert.equal(isOrdered(w, chatId), false);
});

test('whoever slept through the moment does nothing, and an order that waited too long is forgotten', async (t) => {
  const { w, chatId, pass } = await begin(t);
  pass(2 * hour);
  await new Promise(setImmediate);
  assert.equal(isOrdered(w, chatId), false);

  // Ordered in the last moment of a core, and the next one came when it was cold.
  await w.restart(() => {
    endRunners(w.home);
    const store = openStore(path.join(w.home, 'cindertrack.db'));
    store.chats.change(chatId, { warmUntil: Date.now(), foldsEarly: true });
    store.outbox.command(chatId, { type: 'fold' }, 1);
    store.close();
  });
  await until('the order is gone', () => !isOrdered(w, chatId));
  await until('the last runner is cleared away', () => w.runs().length === 0);
  assert.deepEqual(foldedIn(w, chatId), []);
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  assert.equal(w.of(chatId, 'turn')[1]!.body.folds, undefined);
});

test('it survives a restart of the core before the moment', async (t) => {
  const { w, chatId, hand } = await begin(t);
  await w.restart(() => { hand.alarms.clear(); hand.put(57 * minute); });
  hand.ring();
  await until('it is folded', () => foldedIn(w, chatId).length === 1);
  assert.deepEqual(foldedIn(w, chatId), ['early']);
});

test('one that fails holds nothing back and asks for nothing', async (t) => {
  const { w, chatId, pass } = await begin(t, { '*': [began, { step: 'person' }, says('done'), used(250_000), over, { step: 'await', command: 'fold' }, { type: 'turn-began', turnId: 'f{n}' }, { type: 'turn-over', turnId: 'f{n}', how: 'failed', error: { code: 'limit', text: 'No more' } }] });
  pass(57 * minute);
  await w.turns(chatId, 2);
  const { queueHeld, unread, state } = w.line(chatId);
  assert.deepEqual([queueHeld, unread, state, w.chat(chatId).goesOnAt], [false, false, 'resting', null]);
});
