import assert from 'node:assert/strict';
import { test } from 'node:test';

import { forAgent, stepsFor } from '../efforts.ts';

const five = ['low', 'medium', 'high', 'xhigh', 'max'];

test('the steps begin at the lowest useful effort and end at the one that was set, or at the default of the model', () => {
  const steps = (efforts: string[], most: string | null, defaultEffort: string | null = 'high') => stepsFor({ efforts, defaultEffort }, most);
  assert.deepEqual(steps(five, 'high'), ['low', 'medium', 'high']);
  assert.deepEqual(steps(five, null, 'medium'), ['low', 'medium']);
  assert.deepEqual(steps(five, 'gone', 'xhigh'), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(steps(['off', 'minimal', 'low'], null, 'low'), []);
  assert.deepEqual(steps(['none', 'brisk', 'deep', 'abyss'], 'deep'), ['brisk', 'deep']);
  assert.deepEqual([steps(five, 'low'), steps([], null), steps(five, null, null), steps(['max'], 'max')], [[], [], [], []]);
});

test('an agent hears nothing of the climbing', () => {
  assert.deepEqual(forAgent({ model: 'm', effort: 'low', permission: 'ask', fast: false, climbs: five }), { model: 'm', effort: 'low', permission: 'ask', fast: false });
});
