import { expect, test, vi } from 'vitest';
import { flatOf, isLong, type OneFile } from '../diff-list.tsx';
import type { FileDiff } from '../../../protocol/git.ts';
import { createDiffs, nothing, pairsOf, type Diff } from '../diffs.ts';
import { rowsOf } from '../hunks.ts';
import { wordsOf, type Remark } from '../remarks.ts';

const file = (path: string, lines: string[], more: Partial<FileDiff> = {}): FileDiff => ({ path, from: null, how: 'edit', modes: { old: null, new: null }, binary: false, hunks: [{ old: 10, new: 10, heading: '', lines, cut: [] }], added: 1, removed: 1, left: 0, ...more });
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('at most four are asked for at once, the newest wish first, and none twice', async () => {
  const waits: (() => void)[] = [];
  const diff = vi.fn((path: string) => new Promise<{ file: FileDiff }>((resolve) => waits.push(() => resolve({ file: file(path, [' a']) }))));
  const diffs = createDiffs({ diff });
  for (let n = 0; n < 10; n++) diffs.want(`f${n}`, null, 'm');
  diffs.want('f9', null, 'm');
  await settled();
  expect(diff.mock.calls.map(([path]) => path)).toEqual(['f9', 'f8', 'f7', 'f6']);
  waits.splice(0).forEach((done) => done());
  await settled();
  expect(diff).toHaveBeenCalledTimes(8);
  expect(diffs.of('f9').rows.some((row) => row.kind === 'kept')).toBe(true);
  diffs.want('f9', null, 'm');
  await settled();
  expect(diff).toHaveBeenCalledTimes(8);
});

test('a newer version takes the place of the old one, which stays until then; its answer never comes too late', async () => {
  const answers = new Map<number, (answer: { file: FileDiff }) => void>();
  let count = 0;
  const diffs = createDiffs({ diff: () => new Promise((resolve) => answers.set(++count, resolve)) });
  diffs.want('a', null, 'one');
  await settled();
  diffs.want('a', null, 'two');
  await settled();
  answers.get(2)!({ file: file('a', ['+new']) });
  await settled();
  answers.get(1)!({ file: file('a', ['+old']) });
  await settled();
  expect(diffs.of('a').rows.flatMap((row) => (row.kind === 'added' ? [row.text] : []))).toEqual(['new']);
});

test('lines that are hidden open from either side, up to the end of the file', async () => {
  const lines = vi.fn(async (_: string, first: number, last: number) => Array.from({ length: Math.max(0, Math.min(last, 30) - first + 1) }, (_, n) => `line ${first + n}`));
  const diffs = createDiffs({ diff: async (path) => ({ file: file(path, [' x', '+y']) }), lines });
  diffs.want('a', null, 'm');
  await settled();
  const hidden = () => diffs.of('a').rows.flatMap((row) => (row.kind === 'hidden' ? [row] : []));
  expect(hidden().map(({ first, last }) => [first, last])).toEqual([[1, 9], [12, null]]);
  await diffs.open('a', hidden()[1]!, 'above');
  expect(lines.mock.calls).toEqual([['a', 12, 31]]);
  // The file ended before twenty more lines: nothing is hidden below any more.
  expect(hidden().map(({ first, last }) => [first, last])).toEqual([[1, 9]]);
  await diffs.open('a', hidden()[0]!, 'all');
  expect(hidden()).toEqual([]);
});

test('beside each other stand what went and what came in its place', () => {
  const rows = rowsOf([{ old: 1, new: 1, heading: '', lines: [' a', '-b', '-c', '+B', ' d', '+e'], cut: [] }], [], 0);
  expect(pairsOf(rows)).toEqual([{ left: 0, right: 0 }, { left: 1, right: 3 }, { left: 2, right: null }, { left: 4, right: 4 }, { left: null, right: 5 }]);
});

test('a remark whose line is gone stands under the head of its file, also where nothing is left of the difference', () => {
  const listed: OneFile = { path: 'a.ts', from: null, how: 'edit', added: 1, removed: 1, binary: false, conflict: false, mark: 'm' };
  const note = { id: '1', path: 'a.ts', side: 'new', first: 11, last: 11, text: 'Why?', code: 'was' } as const;
  const of = (lines: string[], remark: Remark = note, more: Partial<Diff> = {}) =>
    flatOf(listed, { ...nothing, mark: 'm', file: file('a.ts', lines), rows: rowsOf(file('a.ts', lines).hunks), ...more }, false, false, [remark]).map((one) => (one.is === 'note' ? (one.isLost ? 'lost' : 'note') : one.is));
  expect(of([' a', '+was', ' b'])).toEqual(['file', 'hidden', 'line', 'line', 'note', 'line', 'hidden']);
  expect(of([' a', '+other', ' b'])).toEqual(['file', 'lost', 'hidden', 'line', 'line', 'line', 'hidden']);
  expect(of([' a', '+other', ' b'], { ...note, text: '' })).toEqual(['file', 'hidden', 'line', 'line', 'line', 'hidden']);
  expect(of([], note, { file: null, rows: [] })).toEqual(['file', 'lost', 'said']);
  expect(of([], note, { file: null, rows: [], isLoading: true })).toEqual(['file', 'wait']);
});

test('remarks go to the chat with their places, and an empty one does not', () => {
  const one = { id: '1', path: 'a.ts', side: 'new', first: 12, last: 18, text: ' Why? ' } as const;
  expect(wordsOf([one, { ...one, id: '2', side: 'old', last: 12, text: 'Keep it' }, { ...one, id: '3', text: ' ' }], 'before')).toBe('a.ts:12-18\nWhy?\n\na.ts:12 (before)\nKeep it');
  // The agent may have changed the file meanwhile: by its words the line is found all the same.
  expect(wordsOf([{ ...one, code: '  return a;' }, { ...one, id: '2', code: '  ' }], 'before')).toBe('a.ts:12-18\n> return a;\nWhy?\n\na.ts:12-18\nWhy?');
});

test('a file folds at first when what came and what went are together more than one swipes past, and never for want of a count', () => {
  expect([[0, 0], [900, 100], [900, 101], [0, 5000]].map(([added, removed]) => isLong({ added: added!, removed: removed! }))).toEqual([false, false, true, true]);
  expect(isLong({ added: null, removed: null })).toBe(false);
});
