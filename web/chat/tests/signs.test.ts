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

const presets = [{ name: 'Review Safe', slug: 'review-safe' }, { name: 'Review', slug: 'review' }, { name: 'Đọc kỹ', slug: 'doc-ky' }, { name: '審査', slug: '5eyxhip4datb' }, { name: 'Hidden' }];
const mentions = (text: string) => stretchesOf(text, presets).flatMap(({ text: its, is }) => (is === 'mention' ? [its] : []));

test('a preset is marked where its agent is told of it, and nowhere else', () => {
  expect(mentions('@review look, then @Review safe, @đọc kỹ and @"審査" (@doc-ky).')).toEqual(['@review', '@Review safe', '@đọc kỹ', '@"審査"', '@doc-ky']);
  expect(mentions('Nhờ 🙂 ơi @Đọc kỹ'.normalize('NFD') + ' giúp')).toEqual(['@Đọc kỹ'.normalize('NFD')]);
  expect(mentions('@revew @reviewer @hidden me@review.org a@b @media `@review`')).toEqual([]);
});

test('a skill of ours is marked without any preset', () => {
  expect(stretchesOf('fix it @lean', []).at(-1)).toEqual({ text: '@lean', is: 'mention' });
  expect(stretchesOf('@explain(x)', [])).toEqual([{ text: '@explain(x)', is: 'words' }]);
});

test('files, chats and goals are marked as the list writes them', () => {
  expect(mentions('see @web/chat/a.ts, @src/ and @README.md. Like @“The home page” or @"My café/a b.md"')).toEqual(['@web/chat/a.ts', '@src/', '@README.md', '@“The home page”', '@"My café/a b.md"']);
  expect(mentions('/review @review\n> @a/b')).toEqual(['@review', '@a/b']);
});

test('put together it is the text again', () => {
  for (const text of ['', '/a b\n`c`\n', '/a\n\n- b', '\n\n', '- a\n\n```\nx\n~~~\n```\n`b`c\r\n> d `e` ', '`'.repeat(50), '@review @a/b `@c/d` @“x y” é @review-safe\n- @review', `${'a'.repeat(30_000)}\n- b`]) expect(stretchesOf(text, presets).map((one) => one.text).join('')).toBe(text);
});
