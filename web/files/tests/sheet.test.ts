import { expect, test } from 'vitest';
import { rowsOf, separatorOf } from '../sheet.ts';

const all = async (text: string, separator = ',') => {
  const rows = await rowsOf(text, separator);
  return Array.from({ length: rows.count }, (_, at) => rows.cells(at));
};

test('quotes hold separators, line breaks and quotes; line ends of either kind; the last line needs none', async () => {
  expect(await all('a,b\r\n"x, y","one\ntwo"\n"say ""hi""",\n')).toEqual([['a', 'b'], ['x, y', 'one\ntwo'], ['say "hi"', '']]);
  expect(await all('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']]);
  expect(await all('')).toEqual([]);
  expect(await all('\ufeffname\nx')).toEqual([['name'], ['x']]);
});

test('a quote inside a word is a letter, and one that never ends does not swallow the rest', async () => {
  expect(await all('size\n5" pipe,1\n6,2')).toEqual([['size'], ['5" pipe', '1'], ['6', '2']]);
  expect(await all('a\n"open,1\nb,2')).toEqual([['a'], ['"open', '1'], ['b', '2']]);
});

test('a row begins in the right place also where the text is looked through in pieces', async () => {
  const text = Array.from({ length: 500 }, (_, n) => `${n},"a\n""${n}"""`).join('\n');
  // An odd step comes to stand on every kind of letter.
  const rows = await rowsOf(text, ',', 7);
  expect([rows.count, rows.cells(499), rows.cells(17)]).toEqual([500, ['499', 'a\n"499"'], ['17', 'a\n"17"']]);
});

test('what parts the cells is seen in the first line', () => {
  const seen = [['a;b;"c,d,e,f"\n1,2,3,4,5', 'x.csv'], ['a,b\n', 'x.csv'], ['a,b,c\td', 'x.tsv'], ['one', 'x.csv'], ['a\tb', 'x.csv']] as const;
  expect(seen.map(([text, name]) => separatorOf(text, name))).toEqual([';', ',', '\t', ',', '\t']);
});
