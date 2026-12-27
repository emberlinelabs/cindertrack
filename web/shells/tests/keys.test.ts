import { expect, test } from 'vitest';
import { afterKey, keySends, pasteOf, tapped, type Key } from '../keys.ts';

const plain = { cursorKeys: false, isMac: false };
const key = (name: string, more: Partial<Key> = {}): Key => ({ key: name, ctrl: false, alt: false, shift: false, meta: false, ...more });
const sends = (name: string, more: Partial<Key> = {}, modes = plain) => keySends(key(name, more), modes);

test('arrows, Home and End follow the mode of the program, unless something is held with them', () => {
  const cursorKeys = { ...plain, cursorKeys: true };
  expect(['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].map((name) => sends(name))).toEqual(['\x1b[A', '\x1b[B', '\x1b[C', '\x1b[D', '\x1b[H', '\x1b[F']);
  expect(sends('ArrowUp', {}, cursorKeys)).toBe('\x1bOA');
  expect(sends('End', {}, cursorKeys)).toBe('\x1bOF');
  expect(sends('ArrowUp', { ctrl: true }, cursorKeys)).toBe('\x1b[1;5A');
  expect(sends('ArrowLeft', { shift: true, alt: true })).toBe('\x1b[1;4D');
  expect(sends('ArrowLeft', { alt: true })).toBe('\x1b[1;3D');
  // What the shells of a Mac know as "a word back".
  expect(sends('ArrowLeft', { alt: true }, { ...plain, isMac: true })).toBe('\x1bb');
  expect(sends('ArrowRight', { alt: true }, { ...plain, isMac: true })).toBe('\x1bf');
});

test('function keys and the block above the arrows', () => {
  expect(['F1', 'F4', 'F5', 'F6', 'F10', 'F11', 'F12'].map((name) => sends(name))).toEqual(['\x1bOP', '\x1bOS', '\x1b[15~', '\x1b[17~', '\x1b[21~', '\x1b[23~', '\x1b[24~']);
  expect(sends('F1', { shift: true })).toBe('\x1b[1;2P');
  expect(sends('F5', { ctrl: true })).toBe('\x1b[15;5~');
  expect(['Insert', 'Delete', 'PageUp', 'PageDown'].map((name) => sends(name))).toEqual(['\x1b[2~', '\x1b[3~', '\x1b[5~', '\x1b[6~']);
  // These move the page itself, or paste.
  expect(sends('PageUp', { shift: true })).toBe(null);
  expect(sends('Insert', { shift: true })).toBe(null);
});

test('Enter, Tab, Backspace and Escape', () => {
  expect(sends('Enter')).toBe('\r');
  // A new line for the agents' programs; a phone could not send it otherwise.
  expect(sends('Enter', { shift: true })).toBe('\x1b\r');
  expect(sends('Enter', { alt: true })).toBe('\x1b\r');
  expect(sends('Tab')).toBe('\t');
  expect(sends('Tab', { shift: true })).toBe('\x1b[Z');
  expect(sends('Backspace')).toBe('\x7f');
  expect(sends('Backspace', { ctrl: true })).toBe('\b');
  expect(sends('Backspace', { alt: true })).toBe('\x1b\x7f');
  expect(sends('Escape')).toBe('\x1b');
});

test('Ctrl and Alt with letters and signs, on other alphabets too', () => {
  expect(['a', 'c', 'z', '@', ' ', '[', '\\', ']', '^', '_', '/', '?', '2', '8'].map((name) => sends(name, { ctrl: true }))).toEqual(
    ['\x01', '\x03', '\x1a', '\0', '\0', '\x1b', '\x1c', '\x1d', '\x1e', '\x1f', '\x1f', '\x7f', '\0', '\x7f'],
  );
  expect(sends('с', { ctrl: true, code: 'KeyC' })).toBe('\x03');
  expect(sends('b', { alt: true })).toBe('\x1bb');
  expect(sends('B', { alt: true, shift: true })).toBe('\x1bB');
  expect(sends('c', { ctrl: true, alt: true })).toBe('\x1b\x03');
  expect(sends('ế')).toBe('ế');
  expect(sends('🎄')).toBe('🎄');
});

test('what is not for the program is left alone', () => {
  expect(sends('c', { meta: true })).toBe(null);
  // Copy, find and the like of the app.
  expect(sends('F', { ctrl: true, shift: true })).toBe(null);
  // AltGr writes signs, and so does Option on a Mac.
  expect(sends('@', { ctrl: true, alt: true, composes: true })).toBe(null);
  expect(sends('∫', { alt: true, composes: true })).toBe(null);
  for (const name of ['Shift', 'Control', 'Alt', 'Dead', 'Process', 'Unidentified', 'CapsLock']) expect(sends(name)).toBe(null);
  expect(sends('1', { ctrl: true })).toBe(null);
});

test('a tap puts a key of the row down for one key, a second for all that come, a third lets go', () => {
  expect(afterKey(tapped.none)).toBe('none');
  const forAll = tapped[tapped.none];
  expect(afterKey(afterKey(forAll))).toBe(forAll);
  expect(tapped[forAll]).toBe('none');
  // Without a tap no key puts it down.
  expect(afterKey('none')).toBe('none');
});

test('several lines are one paste, marked when the program asked for it', () => {
  expect(pasteOf('a\r\nb\nc', { bracketed: true })).toEqual({ sends: '\x1b[200~a\rb\rc\x1b[201~', ask: null });
  expect(pasteOf('one line', { bracketed: false })).toEqual({ sends: 'one line', ask: null });
});

test('a paste asks first when it would run line by line, is long, or hides something', () => {
  expect(pasteOf('a\nb', { bracketed: false })).toEqual({ sends: 'a\rb', ask: 'lines' });
  // One line with its end runs at once as well.
  expect(pasteOf('rm -rf x\n', { bracketed: false }).ask).toBe('lines');
  const lines = Array.from({ length: 5000 }, (_, n) => `line number ${n}`).join('\n');
  expect(pasteOf(lines, { bracketed: true }).ask).toBe('long');
  expect(pasteOf(lines, { bracketed: true }).sends).toBe(`\x1b[200~${lines.replaceAll('\n', '\r')}\x1b[201~`);
  expect(pasteOf('a\tb', { bracketed: true }).ask).toBe(null);
  expect(pasteOf('a\x03b', { bracketed: true }).ask).toBe('hidden');
  expect(pasteOf('a\u202eb', { bracketed: true }).ask).toBe('hidden');
});

test('text cannot end the marks of its own paste', () => {
  for (const evil of ['a\x1b[201~rm x', '\x1b[20\x1b[201~1~rm x', 'a\x9b201~rm x']) {
    const { sends, ask } = pasteOf(evil, { bracketed: true });
    expect(ask).toBe('hidden');
    expect(sends.slice(6, -6)).not.toMatch(/[\x1b\x9b]/);
  }
});
