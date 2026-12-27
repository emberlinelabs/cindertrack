import { expect, test } from 'vitest';

import { deedOf, type Pressed } from '../box-keys.ts';
import { entriesOf, valuesOf, webAddress } from '../form.ts';
import { areBeside, moved, nearer, wholePicture } from '../look.ts';
import { isLong, withoutUnseen } from '../paste.ts';
import { matching, pathAsWords, put, tokenAt } from '../suggest.ts';

const key = (name: string, more: Partial<Pressed> = {}): Pressed =>
  ({ key: name, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false, isComposing: false, keyCode: 13, timeStamp: 1000, ...more });
const resting = { isWorking: false, canSteer: true, canNow: true, isTouch: false, composedAt: null };
const working = { ...resting, isWorking: true };

test('Enter sends, goes into the turn while the agent works, and with ⌘ is read at once; where the agent can do neither it waits', () => {
  expect(deedOf(key('Enter'), resting)).toBe('send');
  expect(deedOf(key('Enter', { shiftKey: true }), resting)).toBeNull();
  expect(deedOf(key('Enter'), working)).toBe('steer');
  expect(deedOf(key('Enter', { metaKey: true }), working)).toBe('now');
  expect(deedOf(key('Enter', { metaKey: true }), { ...working, canNow: false })).toBe('steer');
  expect(deedOf(key('Enter'), { ...working, canSteer: false })).toBe('queue');
  expect(deedOf(key('Enter', { metaKey: true }), { ...working, canSteer: false })).toBe('queue');
  expect(deedOf(key('Enter', { metaKey: true }), resting)).toBe('send');
  expect(deedOf(key('a'), resting)).toBeNull();
});

test('under a thumb Enter is a line', () => {
  expect(deedOf(key('Enter'), { ...resting, isTouch: true })).toBeNull();
  expect(deedOf(key('Enter', { metaKey: true }), { ...resting, isTouch: true })).toBe('send');
});

test('who has chosen ⌘ and Enter gets lines from Enter, and ⇧ has it read at once', () => {
  const modded = { ...working, sendWith: 'mod-enter' } as const;
  expect(deedOf(key('Enter'), modded)).toBeNull();
  expect(deedOf(key('Enter', { ctrlKey: true }), { ...modded, isWorking: false })).toBe('send');
  expect(deedOf(key('Enter', { metaKey: true }), modded)).toBe('steer');
  expect(deedOf(key('Enter', { metaKey: true, shiftKey: true }), modded)).toBe('now');
});

test('an Enter that ends a word of an input method does nothing, also where the browser tells of it late', () => {
  expect(deedOf(key('Enter', { isComposing: true }), resting)).toBeNull();
  expect(deedOf(key('Enter', { keyCode: 229 }), resting)).toBeNull();
  expect(deedOf(key('Enter'), { ...resting, composedAt: 990 })).toBeNull();
  expect(deedOf(key('Enter'), { ...resting, composedAt: 1004 })).toBeNull();
  expect(deedOf(key('Enter'), { ...resting, composedAt: 900 })).toBe('send');
  expect(deedOf(key('Escape', { isComposing: true }), working)).toBeNull();
});

test('Stop is Escape, once', () => {
  expect(deedOf(key('Escape'), working)).toBe('stop');
  expect(deedOf(key('Escape', { repeat: true }), working)).toBeNull();
  expect(deedOf(key('Escape'), resting)).toBeNull();
});

test('"@" and "/" are seen where they mean something', () => {
  expect(tokenAt('see @src/ho', 11)).toEqual({ kind: 'file', wanted: 'src/ho', from: 4, to: 11 });
  expect(tokenAt('@', 1)).toEqual({ kind: 'file', wanted: '', from: 0, to: 1 });
  expect(tokenAt('see @"My café/a', 15)).toEqual({ kind: 'file', wanted: 'My café/a', from: 4, to: 15 });
  expect(tokenAt('fix #log', 8)).toEqual({ kind: 'issue', wanted: 'log', from: 4, to: 8 });
  expect([tokenAt('# Title', 1), tokenAt('# Title', 7), tokenAt('a#12', 4)]).toEqual([null, null, null]);
  expect(tokenAt('me@home', 7)).toBeNull();
  expect(tokenAt('see @a b', 8)).toBeNull();
  expect(tokenAt('/rev', 4)).toEqual({ kind: 'command', wanted: 'rev', from: 0, to: 4 });
  expect(tokenAt('/review main', 12)).toBeNull();
  expect(tokenAt('a /rev', 6)).toBeNull();
  expect(tokenAt('/usr/bin is a folder', 20)).toBeNull();
});

test('what is picked takes the place of what was typed', () => {
  const token = tokenAt('see @ri now', 7)!;
  expect(put('see @ri now', token, pathAsWords('src/ring.ts'))).toEqual({ text: 'see @src/ring.ts now', caret: 17 });
  expect(pathAsWords('src/')).toBe('@src/');
  expect(pathAsWords('My café/a.md')).toBe('@"My café/a.md" ');
  // In a folder with a space one can go on.
  const folder = put('@my', tokenAt('@my', 3)!, pathAsWords('My café/'));
  expect(tokenAt(folder.text, folder.caret)).toMatchObject({ wanted: 'My café/' });
  expect(matching([{ name: 'preview', note: '' }, { name: 'review', note: '' }, { name: 'x', note: 'Has a View' }, { name: 'y', note: '' }], 'view').map(({ name }) => name)).toEqual(['preview', 'review', 'x']);
  expect(matching([{ name: 'rebrand', note: '' }, { name: 'superpowers:brainstorming', note: '' }], 'br').map(({ name }) => name), 'one of a plugin by its own name').toEqual(['superpowers:brainstorming', 'rebrand']);
});

test('signs nobody sees are taken out and counted; emoji, Persian and flags stay whole', () => {
  expect(withoutUnseen('rm\u200b -rf\u202e x\ufeff')).toEqual({ text: 'rm -rf x', removed: 3 });
  const whole = 'می\u200cخواهم 👨\u200d👩\u200d👧 🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f} Tiếng Việt';
  expect(withoutUnseen(whole)).toEqual({ text: whole, removed: 0 });
});

test('a trace of fifty lines stays in the box, a log of a thousand goes as a file', () => {
  expect(isLong('    at open (/work/web/chat/composer.tsx:285:14)\n'.repeat(50))).toBe(false);
  expect(isLong('12:00:01 GET /api/chats 200\n'.repeat(1000))).toBe(true);
});

test('a form out of a JSON Schema, with nothing left out', () => {
  const entries = entriesOf({
    required: ['mail', 'size'], type: 'object', properties: {
      mail: { type: 'string', format: 'email', title: 'Mail' }, size: { type: 'string', enum: ['s', 'l'], enumNames: ['Small', 'Large'] },
      count: { type: 'integer', minimum: 1, maximum: 5, default: 2 }, sure: { type: 'boolean' }, tags: { type: 'array', items: { anyOf: [{ const: 'a', title: 'A' }, { const: 'b' }] } },
      deep: { type: 'object' }, note: { type: 'string' },
    },
  });
  expect(entries.map(({ name, kind, required }) => `${name}: ${kind}${required ? ', needed' : ''}`).join('; ')).toBe(
    'mail: text, needed; size: one, needed; count: number; sure: yes-no; tags: some; deep: raw; note: text');
  expect(entries[1]!.options).toEqual([{ value: 's', label: 'Small' }, { value: 'l', label: 'Large' }]);
  expect(entries[2]).toMatchObject({ min: 1, max: 5, first: 2, whole: true });
  const form = new FormData();
  for (const [name, value] of [['mail', 'a@b.c'], ['size', 'l'], ['count', '3'], ['tags', 'a'], ['tags', 'b'], ['deep', '{"x":1}'], ['note', '']] as const) form.append(name, value);
  expect(valuesOf(entries, form)).toEqual({ mail: 'a@b.c', size: 'l', count: 3, sure: false, tags: ['a', 'b'], deep: { x: 1 } });
  expect(entriesOf(undefined)).toEqual([]);
});

test('only pages of the web are opened', () => {
  expect(webAddress('https://a.example/x')?.host).toBe('a.example');
  for (const address of ['javascript:alert(1)', 'file:///etc/passwd', 'vscode://x', 'nonsense']) expect(webAddress(address)).toBeNull();
});

test('pictures come nearer around the finger and never leave their place', () => {
  const view = { width: 800, height: 600 };
  const near = nearer(wholePicture, 2, { x: 100, y: 50 }, view);
  expect(near).toEqual({ scale: 2, x: -100, y: -50 });
  expect(moved(near, 5000, 5000, view)).toEqual({ scale: 2, x: 400, y: 300 });
  expect(nearer(near, 0.1, { x: 0, y: 0 }, view)).toEqual(wholePicture);
  expect(nearer(wholePicture, 100, { x: 0, y: 0 }, view).scale).toBe(8);
  expect([areBeside(2, 1216, 16), areBeside(2, 1215, 16), areBeside(1, 2000, 16)]).toEqual([true, false, false]);
});
