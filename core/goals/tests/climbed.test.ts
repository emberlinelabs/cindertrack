import assert from 'node:assert/strict';
import { test } from 'node:test';

import { worthOf, type Ended } from '../climbed.ts';

const goal = (share: number | null, more: Partial<Ended> = {}): Ended => ({ by: 'claude opus', effort: 'high', climbed: null, share, tokens: 1000, ...more });
const climbed = (share: number, ...efforts: string[]) => goal(share, { effort: efforts.at(-1)!, climbed: efforts.map((effort) => ({ effort })) });
const times = <T>(count: number, make: (at: number) => T) => Array.from({ length: count }, (_, at) => make(at));

test('the middle of both sides, for odd and even counts, and how many came through on the first step', () => {
  const low = [...times(8, (at) => climbed(0.001 * (at + 1), 'low')), climbed(0.02, 'low', 'medium'), climbed(0.03, 'low', 'medium', 'high')];
  const before = times(11, (at) => goal(0.01 * (at + 1)));
  const worth = worthOf([...low, ...before])!;
  assert.deepEqual([worth.unit, worth.low.goals, worth.low.first, worth.before.goals, worth.before.effort], ['share', 10, 8, 11, 'high']);
  assert.ok(Math.abs(worth.low.median! - 0.0055) < 1e-9);
  assert.ok(Math.abs(worth.before.median! - 0.06) < 1e-9);
});

test('another agent or model stays out, and so does a rarer effort', () => {
  const { before, low } = worthOf([...times(10, () => climbed(0.01, 'low')), ...times(10, () => goal(0.02)), ...times(9, () => goal(9, { effort: 'max' })), ...times(20, () => goal(9, { by: 'codex' })), climbed(9, 'low')].map((one, at, all) => (at === all.length - 1 ? { ...one, by: 'codex' } : one)))!;
  assert.deepEqual([low.goals, low.median, before.goals, before.median], [10, 0.01, 10, 0.02]);
});

test('below ten on a side no number is said, and without any that climbed nothing at all', () => {
  const { low, before } = worthOf([...times(9, () => climbed(0.01, 'low')), ...times(10, () => goal(0.02))])!;
  assert.deepEqual([low.median, before.median], [null, 0.02]);
  assert.deepEqual(worthOf([climbed(0.01, 'low')])!.before, { goals: 0, effort: null, median: null });
  assert.equal(worthOf(times(20, () => goal(0.02))), null);
});

test('where the plan of an agent has no meter, tokens are compared, and it is said', () => {
  const worth = worthOf([...times(10, () => goal(null, { climbed: [{ effort: 'low' }], tokens: 500 })), ...times(10, () => goal(null, { tokens: 900 }))])!;
  assert.deepEqual([worth.unit, worth.low.median, worth.before.median], ['tokens', 500, 900]);
});
