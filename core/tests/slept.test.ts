import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sleepWatch } from '../slept.ts';

test('a look that comes much too late says from when to when the computer slept; one a little late, or a clock that was set, says nothing', (t) => {
  let [passed, set] = [0, 1_000_000];
  const told: number[][] = [];
  const watch = sleepWatch(() => set + passed, (...span) => void told.push(span), () => passed);
  t.after(watch.close);
  const looksAt = (at: number) => { passed = at; watch.look(); };
  looksAt(5000);
  looksAt(24_000);
  set += 86_400_000;
  looksAt(29_000);
  assert.deepEqual(told, []);
  looksAt(8_029_000);
  looksAt(8_034_000);
  assert.deepEqual(told, [[set + 29_000, set + 8_029_000]]);
});
