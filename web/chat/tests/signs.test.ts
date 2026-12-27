import { expect, test } from 'vitest';

import { commandIn, stretchesOf } from '../signs.ts';

const marked = (text: string) => stretchesOf(text).filter(({ is }) => is !== 'words').map(({ text: its, is }) => `${is} ${its}`);

test('code, lists, quotes and headings are found where they are meant', () => {
  expect(marked('- one\n  2. two\n> three\n## four')).toEqual(['sign -', 'sign 2.', 'sign >', 'sign ##']);
  expect(marked('run `npm test` then ``a ` b``')).toEqual(['code `npm test`', 'code ``a ` b``']);
  expect(marked('see:\n```ts\n- a\n```\n- b')).toEqual(['code ```ts\n- a\n```\n', 'sign -']);
  expect(marked('-one 2.5 #12 a > b `open\nclose` a-b')).toEqual([]);
  expect(marked('```\nstill open\n- a')).toEqual(['code ```\nstill open\n- a']);
});

test('a command is one at the very beginning, once a space stands behind it; a path or a price is none', () => {
  expect(marked('/ralph-loop:help - quick\n- a `b`')).toEqual(['command /ralph-loop:help', 'sign -', 'code `b`']);
  expect(marked('$count-laps `x`')).toEqual(['command $count-laps', 'code `x`']);
  for (const text of ['/rev', ' /review a', 'see /review a', '/Users/anna/x a', '/ a', '$5 a', '$HOME a']) expect(marked(text), text).toEqual([]);
  expect(['/review', '/review\nmain', '/Users/anna', '/etc/hosts wrong', 'hello'].map(commandIn)).toEqual(['/review', '/review', null, null, null]);
});

test('put together it is the text again', () => {
  for (const text of ['', '/a b\n`c`\n', '/a\n\n- b', '\n\n', '- a\n\n```\nx\n~~~\n```\n`b`c\r\n> d `e` ', '`'.repeat(50), `${'a'.repeat(30_000)}\n- b`]) expect(stretchesOf(text).map((one) => one.text).join('')).toBe(text);
});
