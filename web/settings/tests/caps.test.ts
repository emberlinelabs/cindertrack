import { expect, test } from 'vitest';
import { nextStep } from '../caps.ts';

test('a cap goes up and down by steps, also from a number that is none, and beyond the last nothing stops', () => {
  expect([nextStep(0.02, 1), nextStep(0.02, -1)]).toEqual([0.03, 0.015]);
  expect([nextStep(0.07, 1), nextStep(0.07, -1)]).toEqual([0.08, 0.06]);
  expect([nextStep(0.5, 1), nextStep(null, 1), nextStep(null, -1)]).toEqual([null, null, 0.5]);
  expect([nextStep(0.005, -1), nextStep(0.9, 1), nextStep(0.9, -1)]).toEqual([0.005, null, 0.5]);
});
