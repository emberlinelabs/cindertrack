import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runCourse } from './course.ts';
import { dice } from './dice.ts';
import { isDeep } from '../../../adapters/testkit/deep.ts';

// What each of them compares: rows but for times and ids, that every message was read once and every answer counted once, and that no process is left.

test('core killed in a turn (SIGKILL), started again: the turn went on and the rows equal those of a run without a kill', async (t) => {
  const undisturbed = await runCourse({ kills: 0, rounds: 1, roll: () => 0 });
  const { endings, kills } = await runCourse({ kills: 1, rounds: 1, roll: dice(t) });
  assert.equal(kills, 1);
  assert.deepEqual(endings, undisturbed.endings);
});

test('many kills at random places give the same rows', { skip: !isDeep && 'npm run test:deep' }, async (t) => {
  const most = 20;
  const undisturbed = await runCourse({ kills: 0, rounds: 6, roll: () => 0 });
  const { endings, kills, ms } = await runCourse({ kills: most, rounds: 6, roll: dice(t) });
  t.diagnostic(`${kills} kills in ${ms} ms; undisturbed ${undisturbed.ms} ms`);
  assert.ok(kills >= most * 0.6, `only ${kills} kills fell within the course`);
  assert.deepEqual(endings, undisturbed.endings);
});
