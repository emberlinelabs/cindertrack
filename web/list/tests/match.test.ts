import { expect, test } from 'vitest';
import { fit, ledTo } from '../match.ts';

const shown = (query: string, name: string) => fit(query, name).marks.map(([from, to]) => name.slice(from, to));

test('words without marks find words with them, đ too, and the letters found are marked as written', () => {
  expect(shown('giat', 'App chạy giật khi cuộn')).toEqual(['giật']);
  expect(shown('duong dan', 'Sửa đường dẫn')).toEqual(['đường', 'dẫn']);
  // Written with the marks as letters of their own.
  expect(shown('giat', 'gia\u0323\u0302t')).toEqual(['gia\u0323\u0302t']);
  expect(shown('app', '🔥 Áp dụng App')).toEqual(['App']);
});

test('every word has to stand somewhere, in the name or beside it', () => {
  expect(fit('cache pulse', 'Cache for the metrics page', 'pulse-api').worth).toBeGreaterThan(0);
  expect(fit('cache login', 'Cache for the metrics page', 'pulse-api').worth).toBe(0);
  expect(fit('', 'x').worth).toBe(0);
});

test('the beginning is worth more than the beginning of a word, that more than the inside; the name more than what is beside', () => {
  const worths = [fit('ring', 'ring.tsx'), fit('ring', 'The ring'), fit('ring', 'String'), fit('ring', 'Coal', 'ring')].map(({ worth }) => worth);
  expect(worths).toEqual([...worths].sort((a, b) => b - a));
  expect(new Set(worths).size).toBe(4);
});

test('who types the marks gets the one that has them first', () => {
  expect(fit('giật', 'Vòng lửa giật').worth).toBeGreaterThan(fit('giật', 'Vòng lửa giặt').worth);
});

test('in a narrow line the found word is in view, with a few words before it and its marks where they were', () => {
  const text = '…at midnight you have to clear the cache on the 00:00 hour, then open it again an hour later';
  const at = text.indexOf('hour');
  const led = ledTo({ text, marks: [[at, at + 4], [text.indexOf('hour', at + 1), text.indexOf('hour', at + 1) + 4]] }, 16);
  expect(led.text).toBe('…on the 00:00 hour, then open it again an hour later');
  expect(led.marks.map(([from, to]) => led.text.slice(from, to))).toEqual(['hour', 'hour']);
  expect(ledTo({ text: 'hour hand', marks: [[0, 4]] }, 16)).toEqual({ text: 'hour hand', marks: [[0, 4]] });
  expect(ledTo({ text: `${'a'.repeat(30)}hour`, marks: [[30, 34]] }, 16).text).toBe('…hour');
});
