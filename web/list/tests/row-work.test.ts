import { expect, test } from 'vitest';
import { requestSays } from '../row-work.tsx';

test('a request says what weighs most: a red check, then what a reviewer wants, then what still runs', () => {
  const says = (checks: 'red' | 'running' | 'green' | null, review: 'approved' | 'changes' | 'asked' | null, state: 'open' | 'merged' = 'open') => requestSays({ number: 1200, state, checks, review });
  expect(says('red', 'changes')).toEqual({ text: 'PR #1200, checks failed', isWrong: true });
  expect(says('running', 'changes')).toEqual({ text: 'PR #1200, changes wanted', isWrong: true });
  expect(says('running', 'approved').text).toBe('PR #1200, checks running');
  expect(says('green', 'approved').text).toBe('PR #1200, approved');
  expect(says(null, null)).toEqual({ text: 'PR #1200', isWrong: false });
  expect(says('red', null, 'merged')).toEqual({ text: 'PR #1200, merged', isWrong: false });
});
