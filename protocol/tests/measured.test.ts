import assert from 'node:assert/strict';
import { test } from 'node:test';

import { measured, targetOf } from '../measured.ts';

const at = (printed: string, target: string) => {
  const { value, meets } = measured(printed, targetOf(target) as Exclude<ReturnType<typeof targetOf>, string>);
  return [value, meets];
};

test('a number that can be read in two ways meets nothing that only one of them meets', () => {
  assert.deepEqual(at('median 12,000 ms', '< 17 ms'), ['12,000', null]);
  assert.deepEqual(at('median 12.000 ms', '< 17 ms'), ['12.000', null]);
  assert.deepEqual(at('99,500 requests', '>= 1000'), ['99,500', null]);
  assert.deepEqual(at('12 000 ms', '< 17 ms'), ['12 000', null], 'a space may part thousands or two numbers');
  assert.deepEqual(at('run 3 120 ms', '< 200 ms'), ['3 120', null]);
  assert.deepEqual(at('1.000', '= 1'), ['1.000', null]);
  assert.deepEqual(at('99,500 requests', '>= 5'), ['99,500', true], 'whichever it is');
  assert.deepEqual(at('99,500 requests', '< 5'), ['99,500', false]);
});

test('signs that can mean one thing only are read as that', () => {
  const reads = (printed: string, than: string) => assert.deepEqual(at(printed, `= ${than}`).slice(1), [true], `${printed} is ${than}`);
  for (const text of ['1,234,567', '1.234.567', "1'234'567", '1’234’567', '1_234_567', '1\u00a0234\u00a0567', '1\u202f234\u202f567']) reads(text, '1234567');
  reads('1.234,5', '1234.5');
  reads('1,234.567', '1234.567');
  reads("1'234.5", '1234.5');
  reads('1\u202f234,5', '1234.5');
  reads('12,5', '12.5');
  reads('0,017', '0.017');
  reads('0.125', '0.125');
  reads('.017', '0.017');
  reads('1234.567', '1234.567');
  reads('1e3', '1000');
  reads('1.234e+3', '1234');
  reads('12.', '12');
  reads('16.4ms', '16.4');
  for (const text of ['-3', '−3', '[-3]', '"drift":-3', '4,\t-3']) reads(text, '-3');
  reads('v2-16', '16');
  reads('-1,5', '-1.5');
});

test('what is no single number is not taken for its last piece', () => {
  for (const text of ['1.2.3', '1:05', '0m1.234s', '1m 12s', '1h 3m', '29/30', '1,2,3', '1.234,5.6', '12,34,567']) assert.equal(at(text, '>= 0')[1], null, text);
  assert.deepEqual(at('took 1m 12s', '< 17 s'), ['1m 12s', null]);
});

test('a unit that is another than the wanted one is no match', () => {
  assert.deepEqual(at('took 12 s', '< 17 ms'), ['12 s', null]);
  assert.deepEqual(at('12k', '< 17'), ['12k', null]);
  assert.deepEqual(at('1.2GB', '< 20 MB'), ['1.2GB', null]);
  assert.deepEqual(at('3', '>= 2k'), ['3', null]);
  assert.deepEqual(at('12M', '< 20M'), ['12', true]);
  assert.deepEqual(at('12 seconds', '< 17 s'), ['12', true]);
  assert.deepEqual(at('12 ms', '< 17'), ['12', true]);
  assert.deepEqual(at('12 frames', '< 17 ms'), ['12', true], 'a word is no unit');
});

test('what was kept as the value is judged again as it was the first time', () => {
  for (const [text, target] of [['12,000 ms', '< 17 ms'], ['took 12 s', '< 17 ms'], ['1m 12s', '< 17 s'], ['12 000', '< 17'], ['16,4 ms', '< 17 ms'], ['12k', '< 17']] as const) {
    const [value, meets] = at(text, target);
    assert.deepEqual(at(value as string, target), [value, meets], text);
  }
});

test('the last number counts; none is told', () => {
  assert.deepEqual(at('run 1: 30 ms\nrun 2: 16,4 ms', '< 17 ms'), ['16,4', true]);
  assert.deepEqual(at('no idea', '< 17'), [undefined, null]);
  assert.deepEqual(measured('12,000 ms', null), { value: '12,000', meets: null });
});

test('a target is read the same way, and one that can mean two things is none', () => {
  assert.deepEqual(targetOf('<= 1,5 s'), { sign: '<=', than: 1.5, unit: 's' });
  assert.deepEqual(targetOf('< 1.234,5'), { sign: '<', than: 1234.5, unit: '' });
  assert.deepEqual(targetOf('> -3'), { sign: '>', than: -3, unit: '' });
  assert.deepEqual(targetOf('< 0,017'), { sign: '<', than: 0.017, unit: '' });
  assert.deepEqual(targetOf('< 1e3 ms'), { sign: '<', than: 1000, unit: 'ms' });
  for (const text of ['< 2,000 ms', '< 1.000', '< 2 000 ms', '< 1.2.3', '< 1:30']) assert.equal(targetOf(text), 'unclear', text);
  for (const text of ['fast', '17', '< fast', '!= 3', '', '< about 17']) assert.equal(targetOf(text), 'none', text);
});
