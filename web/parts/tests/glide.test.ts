import { expect, test } from 'vitest';
import { inMs } from '../glide.ts';

test('a time is the same however the build has written it', () => {
  expect(['260ms', ' .26s', '0.26s'].map(inMs)).toEqual([260, 260, 260]);
  expect(inMs('')).toBeNaN();
});
