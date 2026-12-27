import { expect, test } from 'vitest';
import { rangesIn } from '../found-marks.ts';

const found = (html: string, words: string) => {
  const row = document.createElement('div');
  row.innerHTML = html;
  return rangesIn(row, words).map((range) => range.toString());
};

test('words are found as they are drawn: across bold words and links, without marks, not from one paragraph into the next', () => {
  expect(found('<p>Đã sửa <strong>đường</strong> dẫn này</p>', 'duong dan')).toEqual(['đường dẫn']);
  expect(found('<p>one</p><p>two</p>', 'one two')).toEqual([]);
  expect(found('<p>a <b>A</b> á</p>', 'a')).toEqual(['a', 'A', 'á']);
  expect(found('<p>x<span class="sr-only">x</span></p>', 'x')).toEqual(['x']);
  expect(found('<p>a.b axb</p>', 'a.b')).toEqual(['a.b']);
});
