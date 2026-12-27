import { expect, test } from 'vitest';
import { rowsOf, seenOf } from '../hunks.ts';
import { marksOf, type Span, wordsOf } from '../words.ts';

const cut = (text: string, spans: Span[] | undefined) => (spans ?? []).map(([from, to]) => text.slice(from, to));
const words = (old: string, now: string) => {
  const found = wordsOf(old, now);
  return found && [cut(old, found.old), cut(now, found.new)];
};

test('only the words that changed, with the space between two of them', () => {
  expect(words('const total = sum(a, b);', 'const total = add(a, c);')).toEqual([['sum', 'b'], ['add', 'c']]);
  expect(words('the old red door', 'the new blue door')).toEqual([['old red'], ['new blue']]);
  expect(words('a crème brûlée café', 'a crème brulée café')).toEqual([['brûlée'], ['brulée']]);
  expect(words('  same', '    same')).toEqual([['  '], ['    ']]);
});

test('a sign that is not seen counts as it is shown', () => {
  const rows = rowsOf([{ old: 1, new: 1, heading: '', cut: [], lines: ['-call(one, two)', '+call(\u202eone, three)'] }], [], 0);
  expect(cut(seenOf(rows[1]!), marksOf(rows).get(1))).toEqual(['⟨202E⟩', 'three']);
  expect(rows[1]).toMatchObject({ text: 'call(\u202eone, three)' });
});

test('no marks where the lines have little in common, or are too long', () => {
  expect(words('return null;', 'export function other(argument: string) {')).toBeNull();
  expect(words('x'.repeat(401), `${'x'.repeat(400)}y`)).toBeNull();
  expect(words('', '')).toEqual([[], []]);
});

test('a removed line is marked with the added one that is most like it, in order', () => {
  const lines = ['-const a = one(1);', '-const b = two(2);', '+// says what it does', '+const a = one(5);', '+const b = two(6);', ' kept', '-alone'];
  const rows = rowsOf([{ old: 1, new: 1, heading: '', cut: [], lines }], [], 0);
  const marks = marksOf(rows);
  expect([...marks].map(([at, spans]) => [at, cut(lines[at]!.slice(1), spans)]).sort()).toEqual([[0, ['1']], [1, ['2']], [3, ['5']], [4, ['6']]]);
});
