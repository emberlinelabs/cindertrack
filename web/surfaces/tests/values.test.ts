import { afterEach, expect, test } from 'vitest';
import { asText, exact, faultOf, valueOf } from '../values.ts';
import { plotOf, ticksOf, timeTicks } from '../series.ts';

const top = { at: '', index: 0 };
const data = { ms: 16.4, port: 12345, name: 'Ann', at: '2026-12-24T09:05:00', rows: [{ name: 'a', size: 1 }, { name: 'b', size: 2 }], none: [], 'a/b': 7 };
const string = (value: string, spot = top) => valueOf({ '@call': 'formatString', args: { value } }, data, spot);
afterEach(() => { document.documentElement.lang = ''; });

test('a value is what stands in the data, at the top or in an entry of a list', () => {
  expect(valueOf('plain', data, top)).toBe('plain');
  expect(valueOf({ '@path': '/rows' }, data, top)).toBe(data.rows);
  expect(valueOf({ '@path': '/a~1b' }, data, top)).toBe(7);
  expect(valueOf({ '@path': 'name' }, data, { at: '/rows/1', index: 1 })).toBe('b');
  expect(valueOf({ '@path': '.' }, data, { at: '/rows/1', index: 1 })).toBe(data.rows[1]);
  expect(valueOf({ '@path': '/nobody/there' }, data, top)).toBeUndefined();
  expect(valueOf({ '@path': '/name/length' }, data, top)).toBeUndefined();
  expect(valueOf([{ label: { '@path': '/name' }, state: 'done' }], data, top)).toEqual([{ label: 'Ann', state: 'done' }]);
});

test('places and functions in a text', () => {
  expect(string('${/name}: ${/ms} ms')).toBe('Ann: 16.4 ms');
  document.documentElement.lang = 'vi';
  expect(string('${/ms} ms, port ${/port}')).toBe('16,4 ms, port 12345');
  expect(string('\\${/ms} ${/lost}|')).toBe('${/ms} |');
  expect(string('${name} number ${@index(offset: 1)}', { at: '/rows/1', index: 1 })).toBe('b number 2');
  expect(string("${formatDate(value: ${/at}, format: 'HH:mm, d')} and ${formatNumber(value: ${/port}, decimals: 1)}")).toBe('09:05, 24 and 12.345,0');
  expect(string("${pluralize(value: 2, one: 'single', other: '{many}')}")).toBe('{many}');
  expect(string('${broken(')).toBe('');
});

test('checks say what is wrong; one that could hold the page is not asked', () => {
  const check = (call: string, args: object) => faultOf([{ condition: { '@call': call, args }, message: 'Wrong' }], data, top);
  expect(check('required', { value: { '@path': '/none' } })).toBe('Wrong');
  expect(check('required', { value: { '@path': '/name' } })).toBeNull();
  expect(check('numeric', { value: { '@path': '/ms' }, max: 10 })).toBe('Wrong');
  expect(check('regex', { value: 'abc', pattern: '^\\d+$' })).toBe('Wrong');
  const from = performance.now();
  for (const pattern of ['(a+)+$', '(a|a)*$', '(a+b?)*$']) expect(check('regex', { value: `${'a'.repeat(60)}b!`, pattern })).toBeNull();
  expect(performance.now() - from).toBeLessThan(1000);
  expect(check('and', { values: [{ '@call': 'email', args: { value: 'a@b.org' } }, { '@call': 'not', args: { value: true } }] })).toBe('Wrong');
});

test('numbers in the signs of the language, years whole', () => {
  document.documentElement.lang = 'vi';
  expect([exact(2026), exact(12345.678), asText(12345.678), asText({ a: 1 }), asText(null)]).toEqual(['2026', '12.345,678', '12345,678', '{"a":1}', '']);
});

test('points in every form an agent writes them', () => {
  expect(plotOf([3, null, 5], { as: 'line' })).toMatchObject({ kind: 'number', xs: [1, 2, 3], series: [{ values: [3, null, 5] }] });
  expect(plotOf([[1, 5], [2, 6]], { as: 'line' })).toMatchObject({ xs: [1, 2], series: [{ values: [5, 6] }] });
  expect(plotOf([{ name: 'a', size: 1, more: 2 }], { as: 'bar' })).toMatchObject({ kind: 'name', xs: ['a'], series: [{ name: 'size' }, { name: 'more' }] });
  expect(plotOf([{ day: '2026-12-02', a: 2 }, { day: '2026-12-01', a: 1 }], { as: 'line' })).toMatchObject({ kind: 'time', series: [{ values: [1, 2] }] });
  expect(plotOf([{ at: 1_798_000_000_000, a: 2 }], { as: 'line' }).kind).toBe('time');
  // A day no calendar has is a name like any other.
  expect(plotOf([{ day: '2026-13-45', a: 2 }], { as: 'line' })).toMatchObject({ kind: 'name', xs: ['2026-13-45'] });
  expect(plotOf([{ a: 1, b: 2, c: 3 }], { as: 'points', x: 'b', y: ['c'] })).toMatchObject({ xs: [2], series: [{ name: 'c', values: [3] }] });
  for (const strange of [null, 'text', {}, [], [null], [{}], [[]]]) expect(() => plotOf(strange, { as: 'line' })).not.toThrow();
});

test('an axis has round numbers around what is drawn', () => {
  expect(ticksOf(0, 97, 5)).toEqual([0, 20, 40, 60, 80, 100]);
  expect(ticksOf(-3, 4, 4)).toEqual([-4, -2, 0, 2, 4]);
  expect(ticksOf(0.11, 0.42, 4)).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
  expect(ticksOf(5, 5, 4)[0]).toBe(0);
  const noon = new Date('2026-12-24T12:00').getTime();
  expect(timeTicks(noon - 7_000_000, noon, 5).at.map((at) => new Date(at).getMinutes())).toEqual([30, 0, 30, 0].slice(0, timeTicks(noon - 7_000_000, noon, 5).at.length));
});
