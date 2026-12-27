// @vitest-environment node
import { expect, test } from 'vitest';
import { findIn, lineAround, pathsIn, spotOf, type Rows } from '../buffer.ts';

/** Rows of a screen `cols` wide; `letters` a string for each cell, '' behind a wide one. */
function screen(cols: number, ...lines: string[][]): Rows {
  const rows = lines.flatMap((letters) => {
    const parts = [];
    for (let at = 0; at === 0 || at < letters.length; at += cols) parts.push({ isWrapped: at > 0, letters: letters.slice(at, at + cols) });
    return parts;
  });
  return { cols, count: rows.length, row: (n) => rows[n] };
}
const plain = (text: string) => [...text];

test('a line that was broken to fit is read as one, from any of its rows', () => {
  const rows = screen(5, plain('hello world!'), plain('next'));
  expect(lineAround(rows, 1)).toMatchObject({ first: 0, rows: 3, text: 'hello world!' });
  expect(lineAround(rows, 3)).toMatchObject({ first: 3, rows: 1, text: 'next' });
});

test('what is found stands at its cells, also behind wide letters and over the edge', () => {
  const rows = screen(6, ['漢', '', 'a', 'b', 'c', 'd', 'e', 'f'], plain('ABC'), plain('zzz'));
  expect(findIn(rows, 'cde')).toEqual([{ row: 0, col: 4, cells: 3 }]);
  expect(findIn(rows, 'abc')).toEqual([{ row: 0, col: 2, cells: 3 }, { row: 2, col: 0, cells: 3 }]);
  // A capital counts, small letters stand for both.
  expect(findIn(rows, 'ABC')).toEqual([{ row: 2, col: 0, cells: 3 }]);
  expect(findIn(rows, '漢')).toEqual([{ row: 0, col: 0, cells: 2 }]);
  expect(findIn(rows, 'zz')).toHaveLength(1);
  expect(findIn(rows, '')).toEqual([]);
  expect(spotOf(lineAround(rows, 1)!, 6, 4, 6)).toEqual({ row: 0, col: 5, cells: 2 });
});

test('no more than so many are given back', () => {
  expect(findIn(screen(80, ...Array.from({ length: 50 }, () => plain('x x x'))), 'x', 10)).toHaveLength(10);
});

test.each([
  ['  at ring.test.tsx:41:9', ['ring.test.tsx:41:9']],
  ['src/a.ts:12: error, see ./b/c.d.ts, (lib/x.mjs)', ['src/a.ts:12', './b/c.d.ts', 'lib/x.mjs']],
  ['src/a.ts(12,5): error TS1', ['src/a.ts']],
  ['Né/très café.md and "docs/café.md"', ['café.md', 'docs/café.md']],
  ['open https://example.com/a/b.html now', []],
  ['tests 12.558, 1.204 ms, v2.0.0 and e.g. this', []],
  ['modified:   next/web/app.tsx', ['next/web/app.tsx']],
  ['/usr/local/x.log.', ['/usr/local/x.log']],
])('paths in %j', (text, paths) => {
  expect(pathsIn(text).map(({ from, to }) => text.slice(from, to))).toEqual(paths);
});
