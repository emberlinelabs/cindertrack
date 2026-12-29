import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ownGoalOf } from '../own-goal.ts';
import { addChat, freshStore, tell } from './help.ts';

test('what an agent told of its goal, as a line shows it', () => {
  assert.equal(ownGoalOf(null), undefined);
  assert.equal(ownGoalOf({ text: null }), undefined);
  // Kept by an older version: nobody knows whether it still holds.
  assert.equal(ownGoalOf({ text: 'Win', state: 'active' }), undefined);
  assert.deepEqual(ownGoalOf({ text: 'Win', state: 'active', stands: 'at-work', used: 70, cap: null }), { text: 'Win', stands: 'at-work', used: 70 });
  const long = ownGoalOf({ text: '🌧️'.repeat(1_000), stands: 'stuck', reason: 'x'.repeat(1_000) })!;
  assert.ok([...long.text].length <= 301 && long.text.endsWith('…') && !long.text.includes('\uFFFD'));
  assert.ok([...long.reason!].length <= 301);
});

test('the line of a chat has it as long as the agent has it', (t) => {
  const store = freshStore(t);
  const own = () => store.chats.lines(['c'])[0]!.ownGoal;
  assert.equal(own(), undefined);
  tell(store, { type: 'native-goal', text: 'Win', state: 'paused', stands: 'paused' });
  assert.deepEqual(own(), { text: 'Win', stands: 'paused' });
  tell(store, { type: 'native-goal', text: null });
  assert.equal(own(), undefined);
});

test('a chat whose agent has a goal that is not reached is among the first a page hears of, however old it is', (t) => {
  const store = freshStore(t);
  addChat(store, 'newer', { createdAt: 1_000_000 });
  const isNear = () => store.chats.near(2_000_000).includes('c');
  assert.equal(isNear(), false);
  for (const [stands, isTold] of [['paused', true], ['stuck', true], ['reached', false]] as const) {
    tell(store, { type: 'native-goal', text: 'Win', stands });
    assert.equal(isNear(), isTold, stands);
  }
});
