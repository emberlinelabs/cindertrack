// A goal the agent keeps by itself (`/goal`) belongs to its conversation: where that ends, it is gone from the line of the chat.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import { openWorld } from './world.ts';

const person: Step = { step: 'person' };
const says = (word: string): Step => ({ type: 'words', itemId: `w-${word}`, who: 'agent', full: word });
const win = { text: 'Win', stands: 'at-work' as const };

/** A chat of two turns; in the second the agent took a goal. */
async function begin(t: TestContext) {
  const w = await openWorld(t, {
    one: [{ type: 'turn-began', turnId: 't1' }, person, says('one'), { type: 'turn-over', turnId: 't1', how: 'done' }],
    two: [{ type: 'turn-began', turnId: 't2' }, person, { type: 'native-goal', ...win }, says('two'), { type: 'turn-over', turnId: 't2', how: 'done' }],
  });
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.send(chatId, 'two', 'second');
  await w.turns(chatId, 2);
  assert.deepEqual(w.line(chatId).ownGoal, win);
  return { w, chatId };
}

test('it goes with a chat that is cleared', async (t) => {
  const { w, chatId } = await begin(t);
  await w.act({ type: 'clear', chatId });
  assert.equal(w.line(chatId).ownGoal, undefined);
});

test('it goes when the chat goes back, and is there again when that is undone', async (t) => {
  const { w, chatId } = await begin(t);
  await w.act({ type: 'go-back', chatId, itemId: 'second', files: false });
  assert.equal(w.line(chatId).ownGoal, undefined);
  await w.act({ type: 'back-undo', chatId, at: w.line(chatId).wentBack!.at, files: false });
  assert.deepEqual(w.line(chatId).ownGoal, win);
});

test('it goes when the chat moves to another project', async (t) => {
  const { w, chatId } = await begin(t);
  const other = path.join(fs.realpathSync(w.root), 'other');
  fs.mkdirSync(other);
  w.store.projects.add({ id: 'q', name: 'Annex', path: other, missing: false });
  await w.act({ type: 'move', chatId, projectId: 'q' });
  assert.equal(w.line(chatId).ownGoal, undefined);
});
