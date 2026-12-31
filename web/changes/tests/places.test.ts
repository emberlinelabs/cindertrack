import { expect, test } from 'vitest';
import { placesOf } from '../diff-list.tsx';
import type { Row } from '../hunks.ts';

test('one goes from change to change: each run of changed lines is one, and a file that is folded or not here yet is one too', () => {
  const rows = ['kept', 'removed', 'added', 'kept', 'added'].map((kind) => ({ kind }) as Row);
  const line = (path: string, left: number) => ({ is: 'line' as const, key: `${path}//${left}`, path, left, right: null });
  const flat = [{ is: 'file' as const, key: 'a', path: 'a' }, ...[0, 1, 2, 3, 4].map((at) => line('a', at)), { is: 'file' as const, key: 'folded', path: 'folded' }, { is: 'file' as const, key: 'b', path: 'b' }, { is: 'wait' as const, key: 'b//wait', path: 'b' }];
  expect(placesOf(flat, () => rows)).toEqual([2, 5, 6, 8]);
});
