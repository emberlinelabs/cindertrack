import { expect, test } from 'vitest';
import { press, type Vim } from '../vim.ts';

const normal: Vim = { isNormal: true, typed: '', held: '' };

/** Presses the keys one by one; `|` is the caret. A key of several letters stands in `<>`. */
function after(written: string, keys: string, held = ''): string {
  let [text, caret, vim] = [written.replace('|', ''), written.indexOf('|'), { ...normal, held }];
  for (const key of keys.match(/<\w+>|./gsu)!) {
    const made = press(vim, text, caret, key.length > 1 ? key.slice(1, -1) : key);
    if (made.edit) text = text.slice(0, made.edit.from) + made.edit.words + text.slice(made.edit.to);
    vim = made.vim;
    caret = made.caret ?? caret;
    expect(caret, `${written} ${keys}`).toBeGreaterThanOrEqual(0);
    expect(caret, `${written} ${keys}`).toBeLessThanOrEqual(text.length);
  }
  return `${text.slice(0, caret)}|${text.slice(caret)}${vim.isNormal ? '' : ' (writes)'}`;
}

test.each([
  // ways
  ['one |two', 'h', 'one| two'], ['|one', 'h', '|one'], ['one tw|o', 'l', 'one tw|o'], ['|one two', 'w', 'one |two'], ['|a, b', 'w', 'a|, b'], ['|naïve café', 'w', 'naïve |café'],
  ['one |two', 'b', '|one two'], ['one t|wo', 'b', 'one |two'], ['|one two', 'e', 'on|e two'], ['|a b c d', '3w', 'a b c |d'], ['one t|wo', '0', '|one two'], ['  on|e', '^', '  |one'], ['|one\ntwo', '$', 'on|e\ntwo'],
  ['on|e\ntwo', 'j', 'one\ntw|o'], ['one\ntw|o', 'k', 'on|e\ntwo'], ['one\ntwo|', 'gg', '|one\ntwo'], ['|one\ntwo', 'G', 'one\ntw|o'], ['|one two', 'ft', 'one |two'], ['|one two', 'tt', 'one| two'], ['|one', 'fz', '|one'], ['xa|xb', '2fx', 'xa|xb'],
  // taking away
  ['xa|bxc', 'd3fx', 'xa|bxc'],
  ['one |two three', 'dw', 'one |three'], ['one |two', 'dw', 'one| '], ['one |two\nthree', 'dw', 'one| \nthree'], ['o|ne two', 'D', '|o'], ['o|ne', 'x', 'o|e'], ['on|e', 'x', 'o|n'], ['|abcd', '2x', '|cd'], ['o|ne two', 'diw', '| two'],
  ['one\nt|wo\nthree', 'dd', 'one\n|three'], ['one\nt|wo', 'dd', '|one'], ['o|ne', 'dd', '|'], ['o|ne\ntwo\nthree', '2dd', '|three'], ['a|\nb\nc', 'dj', '|c'], ['|one two', 'dfe', '| two'], ['', 'x', '|'],
  // changing
  ['one |two three', 'cw', 'one | three (writes)'], ['one t|wo', 'ciw', 'one | (writes)'], ['one\nt|wo', 'cc', 'one\n| (writes)'], ['one |two', 'C', 'one | (writes)'], ['|one', 'rx', '|xne'],
  // writing
  ['o|ne', 'i', 'o|ne (writes)'], ['on|e', 'a', 'one| (writes)'], ['  o|ne', 'I', '  |one (writes)'], ['|one\ntwo', 'A', 'one|\ntwo (writes)'], ['o|ne\ntwo', 'o', 'one\n|\ntwo (writes)'], ['one\nt|wo', 'O', 'one\n|\ntwo (writes)'],
  // copying
  ['o|ne\ntwo', 'yyp', 'one\n|one\ntwo'], ['one\nt|wo', 'yyp', 'one\ntwo\n|two'], ['one\nt|wo', 'ddP', '|two\none'], ['|one two', 'dwp', 'tone| wo'], ['|ab', 'xp', 'b|a'],
  // half an order that was none
  ['|one', 'dzx', '|ne'], ['|one', 'gzx', '|ne'],
])('%j after %s is %j', (from, keys, to) => expect(after(from || '|', keys)).toBe(to));

test('one step back and forth are the browser\'s', () => {
  expect([press(normal, 'a', 0, 'u').undo, press(normal, 'a', 0, 'redo').undo]).toEqual(['undo', 'redo']);
});
