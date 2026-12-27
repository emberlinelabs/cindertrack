import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GoalStateSchema } from '../../../protocol/goals.ts';
import { move, Refused } from '../states.ts';

const drawn = new Set([
  'working needs-you',
  'needs-you working',
  'working ready',
  'working dropped',
  'ready landing',
  'ready working',
  'landing done',
  'landing needs-you',
  'done landing',
]);

test('every arrow of the drawing goes, every other is refused', () => {
  for (const from of GoalStateSchema.options) {
    for (const to of GoalStateSchema.options) {
      if (drawn.has(`${from} ${to}`)) {
        assert.equal(move(from, to), to);
        continue;
      }
      assert.throws(() => move(from, to), (error: unknown) => error instanceof Refused && error.code === 'goal-state', `${from} → ${to}`);
    }
  }
});
