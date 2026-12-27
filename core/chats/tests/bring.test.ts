import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Adapter, OutsideEvent } from '../../../adapters/contract.ts';
import { scriptedAdapter } from '../../../adapters/testkit/scripted.ts';
import { openWorld, options, until, type World } from './world.ts';

const past: OutsideEvent[] = [
  { at: 1, place: 0, event: { type: 'turn-began', turnId: 'past' } },
  { at: 1, place: 1, event: { type: 'words', itemId: 'asked', who: 'person', full: 'Long ago' } },
  { at: 2, place: 2, event: { type: 'words', itemId: 'said', who: 'agent', full: 'Yes' } },
  { at: 2, place: 3, event: { type: 'turn-over', turnId: 'past', how: 'done' } },
];
const telling = (read: () => OutsideEvent[]): Adapter => ({ ...scriptedAdapter(), async *readOutside() { yield* read(); } });
const old = 'old000000000';
const put = (w: World) => w.store.chats.add({ id: old, projectId: 'p', title: 'Old', adapter: 'scripted', options, folder: w.work, createdAt: 1, agentSession: 'session' });

test('a chat that came with its session alone has its past before the agent goes on in it, and can be branched unopened', async (t) => {
  const w = await openWorld(t, {}, { outsideOf: [telling(() => past)] });
  put(w);
  await w.act({ type: 'branch', chatId: old, itemId: null, newChatId: 'branched0000' });
  assert.deepEqual(w.said('branched0000').slice(0, 2), ['> Long ago', 'Yes']);
  assert.equal(w.store.outside.waitsFor('branched0000'), null);
  await w.send(old, 'and now');
  await w.turns(old, 2);
  assert.deepEqual(w.said(old), ['> Long ago', 'Yes', '> and now', 'and now']);
  assert.deepEqual(w.startOf(old).resume, { agentSession: 'session', asNew: false });
});

test('a past that cannot be shown is said once and stops nobody; one that cannot be read now keeps the message back', async (t) => {
  t.mock.method(console, 'error', () => {});
  const mute = await openWorld(t, {}, { outsideOf: [scriptedAdapter()] });
  put(mute);
  await mute.core.bring(old);
  await mute.core.bring(old);
  assert.deepEqual(mute.of(old, 'said').map(({ body }) => body.level), ['info']);
  await mute.send(old, 'and now');
  await mute.turns(old, 1);
  assert.deepEqual(mute.said(old), ['> and now', 'and now']);

  let isDown = true;
  const w = await openWorld(t, {}, { outsideOf: [telling(() => { if (isDown) throw new Error('no answer'); return past; })] });
  put(w);
  await w.core.bring(old);
  await w.send(old, 'and now');
  await until('it is held', () => w.line(old).queueHeld);
  assert.deepEqual([w.of(old, 'said').length, w.runs()], [2, []]);
  assert.match(w.of(old, 'said')[0]!.body.text, /no answer/);
  isDown = false;
  await w.act({ type: 'queue-go-on', chatId: old });
  await w.turns(old, 2);
  assert.deepEqual(w.said(old), ['> Long ago', 'Yes', '> and now', 'and now']);
});
