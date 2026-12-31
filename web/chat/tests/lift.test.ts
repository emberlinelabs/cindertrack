import { expect, test } from 'vitest';
import { placeAt } from '../lift.ts';

const lines = [{ top: 0, high: 40 }, { top: 40, high: 40 }, { top: 80, high: 80 }, { top: 160, high: 40 }];

test('a line takes the place of a neighbour once it is half over it, however high that is', () => {
  expect(placeAt(lines, 1, 39, 0)).toBe(1);
  expect(placeAt(lines, 1, 41, 0)).toBe(2);
  expect(placeAt(lines, 1, 101, 0)).toBe(3);
  expect(placeAt(lines, 3, -39, 0)).toBe(3);
  expect(placeAt(lines, 3, -41, 0)).toBe(2);
  expect(placeAt(lines, 3, -900, 0)).toBe(0);
});

test('before what the agent has already there is no place', () => {
  expect(placeAt(lines, 3, -900, 1)).toBe(1);
});
