import { expect, test } from 'vitest';
import { readDiff } from '../../../chat/diff.ts';
import { differenceOf } from '../../../../protocol/two-texts.ts';

const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);

test('two changes far apart are told with what stands around them, and the rest is left out', () => {
  const before = lines(1, 40);
  const after = before.with(4, 'five').toSpliced(30, 1);
  const rows = readDiff(differenceOf(`${before.join('\n')}\n`, `${after.join('\n')}\n`));
  expect(rows.filter(({ kind }) => kind === 'minus' || kind === 'plus')).toMatchObject([
    { kind: 'minus', at: 5, text: 'line 5' }, { kind: 'plus', at: 5, text: 'five' }, { kind: 'minus', at: 31, text: 'line 31' },
  ]);
  expect(rows.filter(({ kind }) => kind === 'skip')).toHaveLength(2);
  expect(rows.filter(({ kind }) => kind === 'same')).toHaveLength(12);
});

/** What a difference leads to when it is carried out, and how many lines it says have changed. */
function carriedOut(before: string[], after: string[]) {
  const kept = readDiff(differenceOf(before.join('\n'), after.join('\n'))).filter((row) => row.kind !== 'skip');
  const changed = kept.filter(({ kind }) => kind !== 'same');
  const rest = before.toSpliced(0, 0);
  for (const { at } of changed.filter(({ kind }) => kind === 'minus').reverse()) rest.splice(at - 1, 1);
  for (const { at, text } of changed.filter(({ kind }) => kind === 'plus')) rest.splice(at - 1, 0, text);
  return { rest, changed: changed.length };
}

test('carried out it gives the other text, by the fewest lines, also where many lines are equal', () => {
  const cases: [string, string, number][] = [
    ['abcabba', 'cbabac', 5], ['aaaa', 'aa', 2], ['ab', 'ba', 2], ['xaxbxc', 'axbxcx', 2], ['abc', 'def', 6], ['aXbXc', 'abc', 2],
  ];
  for (const [from, to, fewest] of cases) expect(carriedOut([...from], [...to]), `${from} ${to}`).toEqual({ rest: [...to], changed: fewest });
  // Too many equal lines to look through: one block, and still right.
  const [many, others] = [['a', ...Array(900).fill('x'), 'b'], ['c', ...Array(800).fill('x'), 'd']];
  expect(carriedOut(many, others)).toEqual({ rest: others, changed: 1704 });
});

test('nothing against something, and the same against itself', () => {
  expect(differenceOf('', 'a\nb\n')).toBe('@@ -1 +1 @@\n+a\n+b');
  expect(differenceOf('a\n', '')).toBe('@@ -1 +1 @@\n-a');
  expect(differenceOf('a\nb', 'a\nb\n')).toBe('');
});
