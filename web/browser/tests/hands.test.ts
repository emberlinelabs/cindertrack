import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Hand } from '../../../protocol/browser.ts';
import { hearHands } from '../hands.ts';
import { fitted } from '../point.ts';

let box: HTMLElement;
let field: HTMLTextAreaElement;
let said: Hand[];
let end: () => void;
let addressed = 0;
let mayTouch = true;
beforeEach(() => {
  mayTouch = true;
  document.body.innerHTML = '<div><textarea></textarea></div>';
  box = document.querySelector('div')!;
  field = document.querySelector('textarea')!;
  box.setPointerCapture = () => {};
  said = [];
  const size = { width: 100, height: 100 };
  end = hearHands({ box, field, view: () => fitted(size, size), setView() {}, mayTouch: () => mayTouch, say: (hand) => said.push(hand), pointing: () => null, toAddress: () => addressed++ });
});
afterEach(() => end());

const composes = (name: string, data = '') => field.dispatchEvent(Object.assign(new Event(name), { data }));
const key = (name: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more });
  field.dispatchEvent(event);
  return event;
};
const texts = () => said.map((hand) => ('text' in hand ? `${hand.type} ${hand.text}` : hand.type === 'key' ? `${hand.key} ${hand.down ? 'down' : 'up'}` : hand.type));

test('a key goes in as a key; one an input method has does not, and what comes of it does', () => {
  key('a');
  key('Process', { keyCode: 229 });
  composes('compositionstart');
  composes('compositionupdate', 'tiê');
  composes('compositionend', 'tiế');
  // A syllable some programs send as one key, and a word the keyboard of a phone puts in.
  key('ếng');
  field.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: 'xin ', cancelable: true }));
  field.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', cancelable: true }));
  expect(texts()).toEqual(['a down', 'compose tiê', 'text tiế', 'text ếng', 'text xin ', 'Backspace down', 'Backspace up']);
});

test('what is held is let go of with the focus; commands of the app stay with the app', () => {
  key('Shift');
  field.dispatchEvent(new FocusEvent('blur'));
  const command = { ctrlKey: true };
  expect(key('k', command).defaultPrevented).toBe(false);
  expect(key('l', command).defaultPrevented).toBe(true);
  key('a', command);
  expect(addressed).toBe(1);
  expect(texts()).toEqual(['Shift down', 'Shift up', 'ControlOrMeta down', 'a down', 'a up', 'ControlOrMeta up']);
});

test('Tab and Escape go into the page, but lead on through the app while nothing goes in', () => {
  expect([key('Tab').defaultPrevented, key('Escape').defaultPrevented]).toEqual([true, true]);
  expect(texts()).toEqual(['Tab down', 'Escape down']);
  mayTouch = false;
  expect([key('Tab').defaultPrevented, key('Escape').defaultPrevented]).toEqual([false, false]);
  expect(said).toHaveLength(2);
});

test('two quick presses are one double press; the end of a drag beside the picture stays at its edge', () => {
  const press = (name: string, x: number, y: number) => box.dispatchEvent(new PointerEvent(name, { clientX: x, clientY: y, button: 0, pointerType: 'mouse', bubbles: true, cancelable: true }));
  press('pointerdown', 10, 10);
  press('pointerup', 10, 10);
  press('pointerdown', 11, 10);
  press('pointerup', 300, -20);
  expect(said.map((hand) => hand.type === 'press' && [hand.down, hand.clicks, hand.x, hand.y])).toEqual([[true, 1, 10, 10], [false, 1, 10, 10], [true, 2, 11, 10], [false, 2, 99, 0]]);
});
