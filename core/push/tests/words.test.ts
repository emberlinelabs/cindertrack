import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GoalLine } from '../../../protocol/goals.ts';
import type { Matter } from '../when.ts';
import { ringFor } from '../words.ts';

test('the ring of a question that goes on by itself says until when it waits, unless rings hide their words', () => {
  const it = { kind: 'asks', tag: 't', chatId: 'c', goalId: 'g' } as Matter;
  const goesOnAt = new Date().setHours(14, 20, 0, 0);
  const ring = (hidden: boolean, more: object) => ringFor(it, { chat: null, goal: { title: 'Discount', question: { id: 'q', text: 'Up?', options: [], ...more } } as unknown as GoalLine, limitEnds: null, badge: 1 }, { language: 'de', hidden }).body;
  assert.match(ring(false, { goesOnAt }), /14:20/);
  assert.doesNotMatch(ring(false, {}), /\d/);
  assert.doesNotMatch(ring(true, { goesOnAt }), /\d/);
});
