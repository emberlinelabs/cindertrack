import { expect, test, vi } from 'vitest';
import { confirmsWord, markedIn, piecesOf, sendsWords } from '../match.ts';

test('a text falls into what was found and what lies between', () => {
  expect(piecesOf('src/list.ts', [[4, 6], [8, 9]])).toEqual([
    { text: 'src/', found: false }, { text: 'li', found: true }, { text: 'st', found: false }, { text: '.', found: true }, { text: 'ts', found: false },
  ]);
  expect(piecesOf('abc', [])).toEqual([{ text: 'abc', found: false }]);
  expect(piecesOf('abc', [[0, 3]])).toEqual([{ text: 'abc', found: true }]);
  expect(piecesOf('', [])).toEqual([]);
});

test('the first hit is marked until the person chose another, and that one as long as it is there', () => {
  const hits = [{ path: 'a' }, { path: 'b' }];
  expect(markedIn(hits, null)).toBe(0);
  expect(markedIn(hits, 'b')).toBe(1);
  expect(markedIn(hits, 'gone')).toBe(0);
  expect(markedIn([], 'b')).toBe(-1);
});

test('the Enter that ends a word of an input method opens nothing', () => {
  expect(confirmsWord({ isComposing: true, keyCode: 13 })).toBe(true);
  expect(confirmsWord({ isComposing: false, keyCode: 229 })).toBe(true);
  expect(confirmsWord({ isComposing: false, keyCode: 13 })).toBe(false);
});

test('in a field of several lines Enter sends, but not under a thumb, with ⇧, or at the end of a word of an input method', () => {
  const sends = (isTouch: boolean, more: KeyboardEventInit = {}) => {
    vi.stubGlobal('matchMedia', () => ({ matches: isTouch }));
    return sendsWords(new KeyboardEvent('keydown', { key: 'Enter', ...more }));
  };
  expect([sends(false), sends(true), sends(false, { shiftKey: true }), sends(false, { isComposing: true }), sends(false, { keyCode: 229 }), sends(false, { key: 'a' })]).toEqual([true, false, false, false, false, false]);
  vi.unstubAllGlobals();
});
