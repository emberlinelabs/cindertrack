import { expect, test } from 'vitest';
import { plain, printed, whyFailed } from '../printed.ts';

test('colours and weight are kept, every other escape goes', () => {
  expect(printed('\x1b[1;31mred\x1b[0m plain \x1b[92mgreen\x1b[39m\x1b[2mfaint\x1b[22m')).toEqual([
    { text: 'red', colour: 'red', isBold: true }, { text: ' plain ' }, { text: 'green', colour: 'green' }, { text: 'faint', isFaint: true },
  ]);
  expect(plain('\x1b]0;title\x07a\x1b[2K\x1b[1Gb\x1b(B\x1b]8;;https://a.dev\x1b\\link\x1b]8;;\x1b\\\x1b[?25lc\x07')).toBe('ablinkc');
  expect(printed('\x1b[38;5;2mg\x1b[38;2;1;2;3mx\x1b[48;5;1my')).toEqual([{ text: 'g', colour: 'green' }, { text: 'x' }, { text: 'y' }]);
});

test('a line written over is its last state', () => {
  expect(plain('10 %\r50 %\r100 %\nend\r\n')).toBe('100 %\nend\n');
});

test('why it failed is the first line that speaks of trouble, else the last one', () => {
  expect(whyFailed('> test\n0 errors so far\n\x1b[31mTypeError: x is undefined\x1b[0m\n  at a\nerror Command failed')).toBe('TypeError: x is undefined');
  expect(whyFailed('one\ntwo\n\n')).toBe('two');
  expect(whyFailed('  ')).toBeNull();
});
