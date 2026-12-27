import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { expect, test } from 'vitest';
import { createBlocks } from '../blocks.ts';

function cut(text: string, size = text.length || 1): string[] {
  const blocks = createBlocks();
  for (let at = 0; at < text.length; at += size) blocks.add(text.slice(at, at + size));
  return blocks.read();
}

const fence = '```';
const cases: [string, string, string[]][] = [
  ['paragraphs and a heading', '# One\n\ntwo\nthree\n\nfour', ['# One\n\n', 'two\nthree\n\n', 'four']],
  ['several blank lines, also at the start', '\n\none\n \n\t\n\ntwo\n', ['\n\none\n \n\t\n\n', 'two\n']],
  ['CRLF', `one\r\n\r\n${fence}js\r\na\r\n\r\nb\r\n${fence}\r\n\r\ntwo`, ['one\r\n\r\n', `${fence}js\r\na\r\n\r\nb\r\n${fence}\r\n\r\n`, 'two']],
  ['an open fence', `one\n\n${fence}js\na\n\nb\n\nc`, ['one\n\n', `${fence}js\na\n\nb\n\nc`]],
  ['a fence ends only with its own sign, as long or longer', `~~~~\na\n\n${fence}\n\n~~~\n\n~~~~~\n\nb`, [`~~~~\na\n\n${fence}\n\n~~~\n\n~~~~~\n\n`, 'b']],
  ['a line of code in backticks is no fence', '```a``` b\n\nc', ['```a``` b\n\n', 'c']],
  ['a list that goes on after a blank line', '- a\n\n- b\n\n  more of b\n\nafter', ['- a\n\n- b\n\n  more of b\n\n', 'after']],
  ['a numbered list', '1. a\n\n2) b\n\n10. c\n\n1984 was', ['1. a\n\n2) b\n\n10. c\n\n', '1984 was']],
  ['a list and a line of its own', '- a\n\n**b**\n\n---\n\nc', ['- a\n\n', '**b**\n\n', '---\n\n', 'c']],
  ['a fence in a list', `- a\n  ${fence}\n  x\n\n  y\n  ${fence}\n\n  z\n\nafter`, [`- a\n  ${fence}\n  x\n\n  y\n  ${fence}\n\n  z\n\n`, 'after']],
  ['a fence at the edge ends the list', `1. a\n${fence}\nx\n\ny\n${fence}\n\nz`, [`1. a\n${fence}\nx\n\ny\n${fence}\n\n`, 'z']],
  ['a rule and a heading end a list', `- a\n---\n  ${fence}\n  x\n\ny\n${fence}\n\n- b\n# H\n  ${fence}\nx\n\ny`, [`- a\n---\n  ${fence}\n  x\n\ny\n${fence}\n\n`, `- b\n# H\n  ${fence}\nx\n\ny`]],
  ['a list in a fence is code', `${fence}\n- a\n\nb\n${fence}\n\nc`, [`${fence}\n- a\n\nb\n${fence}\n\n`, 'c']],
  ['a table without its end', 'a\n\n| x | y |\n|---|---|\n| 1 | 2', ['a\n\n', '| x | y |\n|---|---|\n| 1 | 2']],
  ['a quote with a fence in it', `> ${fence}\n> a\n>\n> b\n\nc`, [`> ${fence}\n> a\n>\n> b\n\n`, 'c']],
  ['code by its indent', 'a\n\n    x\n\n    y\n\nb', ['a\n\n    x\n\n    y\n\n', 'b']],
  ['HTML with blank lines', '<details>\n<summary>S</summary>\n\nx\n\n<details>\n\ny\n\n</details>\n\nz\n\n</details>\n\nafter', ['<details>\n<summary>S</summary>\n\nx\n\n<details>\n\ny\n\n</details>\n\nz\n\n</details>\n\n', 'after']],
  ['a comment and a lone tag', '<!-- a\n\nb -->\n\n<br>\n\nc', ['<!-- a\n\nb -->\n\n', '<br>\n\n', 'c']],
  ['maths', '$$\na\n\nb\n$$\n\nc', ['$$\na\n\nb\n$$\n\n', 'c']],
  ['money is no maths', '$$5 and $$6\n\nc', ['$$5 and $$6\n\n', 'c']],
  ['nothing', '', []],
];

test.each(cases)('%s', (_, text, blocks) => {
  expect(cut(text)).toEqual(blocks);
});

test('the pieces it comes in change nothing', () => {
  for (const [name, text] of cases) for (const size of [1, 2, 3, 7]) expect(cut(text, size), `${name}, ${size} at a time`).toEqual(cut(text));
});

test('block by block it looks as the whole does', () => {
  const draw = (text: string) => renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>).replaceAll(/\s*\n\s*/g, '\n').trim();
  for (const [name, text] of cases) {
    expect(cut(text).map(draw).filter(Boolean).join('\n'), name).toBe(draw(text));
    expect(cut(text).join(''), name).toBe(text);
  }
});

test('a block that is finished never changes again', () => {
  const blocks = createBlocks();
  const text = cases.map(([, one]) => one).join('\n\n');
  let before: string[] = [];
  for (const sign of text) {
    blocks.add(sign);
    const now = blocks.read();
    expect(now.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
    before = now;
  }
});

test('a line after a list is a block of its own as soon as its first letter is there', () => {
  expect(cut('- a\n\nHel', 1)).toEqual(['- a\n\n', 'Hel']);
  // This may still become a list line or a rule.
  expect(cut('- a\n\n-', 1)).toEqual(['- a\n\n-']);
});

test('set takes what is new, and begins anew when the text is another', () => {
  const blocks = createBlocks();
  blocks.set('one\n\ntw');
  blocks.set('one\n\ntwo\n\nthree');
  expect(blocks.read()).toEqual(['one\n\n', 'two\n\n', 'three']);
  blocks.set('other');
  expect(blocks.read()).toEqual(['other']);
});

test('200,000 characters in pieces of 20 come out whole, well before a test gives up', () => {
  const part = `A naïve paragraph with accents, long enough to look real.\n\n- one\n- two\n\n${fence}ts\nconst a = 1;\n\nconst b = 2;\n${fence}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n`;
  const text = part.repeat(Math.ceil(200_000 / part.length)).slice(0, 200_000);
  const pieces = Array.from({ length: 10_000 }, (_, n) => text.slice(n * 20, n * 20 + 20));
  const blocks = createBlocks();
  // Work that grew with the square of the length would take minutes here.
  for (const piece of pieces) {
    blocks.add(piece);
    blocks.read();
  }
  expect(blocks.read().join('')).toBe(text);

  // One fence of this size, and one line.
  for (const long of [`${fence}\n${'x\n\n'.repeat(66_000)}`, 'x'.repeat(200_000)]) expect(cut(long, 20)).toHaveLength(1);
});
