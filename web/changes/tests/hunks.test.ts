import { expect, test } from 'vitest';
import type { Hunk } from '../../../protocol/git.ts';
import { placeOf, type Row, rowsOf, runOf, toOpen } from '../hunks.ts';

const hunk = (old: number, now: number, lines: string[], heading = ''): Hunk => ({ old, new: now, lines, heading, cut: [] });
/** `old new sign text`, or `hidden first-last`. */
const short = (rows: Row[]) =>
  rows.map((row) => (row.kind === 'hidden' ? `hidden ${row.first}-${row.last ?? ''}${row.heading && ` ${row.heading}`}` : `${row.old ?? '.'} ${row.new ?? '.'} ${row.text}${row.noEnd ? '|' : ''}`));

const hunks = [hunk(5, 5, [' a', '-b', '+c', '+d', ' e'], 'one()'), hunk(30, 31, ['-x', '\\', '+y'], 'two()')];

test('numbers of both sides, and what lies hidden between, with its heading', () => {
  expect(short(rowsOf(hunks))).toEqual(['hidden 1-4 one()', '5 5 a', '6 . b', '. 6 c', '. 7 d', '7 8 e', 'hidden 9-30 two()', '30 . x|', '. 31 y', 'hidden 32-']);
  expect(short(rowsOf(hunks, [], 31)).at(-1)).toBe('. 31 y');
});

test('a new, a deleted and an emptied stretch: a side without lines counts from the line before it', () => {
  expect(short(rowsOf([hunk(0, 1, ['+a', '+b'])], [], 2))).toEqual(['. 1 a', '. 2 b']);
  expect(short(rowsOf([hunk(1, 0, ['-a'])], [], 0))).toEqual(['1 . a']);
  expect(short(rowsOf([hunk(3, 2, ['-c'])], [], 4))).toEqual(['hidden 1-2', '3 . c', 'hidden 3-4']);
  expect(rowsOf([])).toEqual([]);
});

test('a stretch opens from above, from below, or as a whole, and closes up when all is there', () => {
  const gap = rowsOf(hunks)[6] as Row & { kind: 'hidden' };
  expect(toOpen(gap, 'above')).toEqual({ first: 9, last: 28 });
  expect(toOpen(gap, 'below')).toEqual({ first: 11, last: 30 });
  expect(toOpen(gap, 'all')).toEqual({ first: 9, last: 30 });
  const rows = rowsOf(hunks, [{ first: 9, lines: ['i', 'ii'] }, { first: 30, lines: ['xxx'] }]);
  expect(short(rows).slice(6, 10)).toEqual(['8 9 i', '9 10 ii', 'hidden 11-29', '29 30 xxx']);
  const end = rowsOf(hunks, [{ first: 32, lines: ['z'] }]);
  expect(short(end).slice(-2)).toEqual(['31 32 z', 'hidden 33-']);
  expect(toOpen(end.at(-1) as Row & { kind: 'hidden' }, 'below')).toEqual({ first: 33, last: 52 });
});

test('a remark stays on its side and before a hidden stretch', () => {
  const rows = rowsOf(hunks);
  expect(runOf(rows, 1, 5)).toEqual({ side: 'new', first: 5, last: 8, rows: [1, 5] });
  expect(runOf(rows, 5, 0)).toEqual({ side: 'new', first: 5, last: 8, rows: [1, 5] });
  expect(runOf(rows, 1, 9)).toMatchObject({ first: 5, last: 8 });
  expect(runOf(rows, 2, 5)).toEqual({ side: 'old', first: 6, last: 6, rows: [2, 2] });
  expect(runOf(rows, 0, 3)).toBeNull();
});

test('a remark goes with its line when the file is changed, and stands nowhere once that is gone', () => {
  const rows = rowsOf([hunk(5, 5, [' a', '-b', '+new', '+c', '+c', ' }', ' e'])]);
  const at = (last: number, code: string | undefined, side: 'old' | 'new' = 'new') => {
    const row = rows[placeOf(rows, { side, last, code })];
    return row && row.kind !== 'hidden' ? [row[side], row.text] : null;
  };
  expect([at(6, 'new'), at(40, 'new'), at(6, 'gone')]).toEqual([[6, 'new'], [6, 'new'], null]);
  expect([at(7, 'c'), at(8, 'c'), at(6, 'c')], 'one of several').toEqual([[7, 'c'], [8, 'c'], null]);
  expect([at(6, 'b', 'old'), at(6, 'b'), at(5, 'c', 'old')]).toEqual([[6, 'b'], null, null]);
  expect([at(6, undefined), at(40, undefined)], 'from before the words were kept').toEqual([[6, 'new'], null]);
});
