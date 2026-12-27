import { expect, test } from 'vitest';
import { planAsItWent } from '../steps.ts';
import { writer } from './rows.ts';

const plan = (...steps: [string, 'open' | 'doing' | 'done'][]) => ({ kind: 'plan', steps: steps.map(([text, state]) => ({ text, state })) }) as const;

test('a plan that changed says what is new and what was dropped', () => {
  const it = writer();
  it.does(plan(['a', 'doing'], ['b', 'open'], ['x', 'done']));
  const last = it.does(plan(['a', 'done'], ['c', 'doing']));
  expect(planAsItWent(it.rows, last).map(({ text, was }) => [text, was])).toEqual([['a', null], ['c', 'new'], ['b', 'dropped']]);
});

test('another plan altogether is only itself', () => {
  const it = writer();
  it.does(plan(['a', 'open']));
  const last = it.does(plan(['b', 'open'], ['c', 'open']));
  expect(planAsItWent(it.rows, last).map(({ was }) => was)).toEqual([null, null]);
});
