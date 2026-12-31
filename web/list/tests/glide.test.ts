import { expect, test } from 'vitest';
import { hasMoved } from '../glide.ts';

test('lines glide when they change places or one goes, and not when some only come', () => {
  expect(hasMoved(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(false);
  expect(hasMoved(['a', 'b', 'c'], ['c', 'a', 'b'])).toBe(true);
  expect(hasMoved(['a', 'b', 'c'], ['a', 'c'])).toBe(true);
  expect(hasMoved(['a', 'b'], ['a', 'helper', 'b'])).toBe(false);
  // Into a group that was not there before.
  expect(hasMoved(['running', 'a', 'b'], ['needs', 'b', 'running', 'a'])).toBe(true);
});
