import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { hearTouch, type TouchActs } from '../touch.ts';

let place: HTMLElement;
let end: () => void;
const acts = { line: vi.fn<() => number>(), scroll: vi.fn(), tap: vi.fn(() => false), hold: vi.fn(), extend: vi.fn(), pinch: vi.fn() } satisfies TouchActs;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  vi.clearAllMocks();
  acts.line.mockReturnValue(20);
  place = document.body.appendChild(document.createElement('div'));
  Object.defineProperty(place, 'clientHeight', { value: 600 });
  end = hearTouch(place, acts);
});
afterEach(() => {
  end();
  place.remove();
  vi.useRealTimers();
});

const finger = (name: 'down' | 'move' | 'up' | 'cancel', x: number, y: number, pointerId = 1, pointerType = 'touch') =>
  place.dispatchEvent(new PointerEvent(`pointer${name}`, { clientX: x, clientY: y, pointerId, pointerType, bubbles: true }));
/** Whether the browser may make up a click from it. */
const lifts = () => place.dispatchEvent(new Event('touchend', { cancelable: true }));
const lines = () => acts.scroll.mock.calls.reduce((sum, [some]) => sum + some, 0);

/** Goes there in so many frames, as a finger does. */
function glides(from: number, to: number, frames: number): void {
  finger('down', 5, from);
  for (let n = 1; n <= frames; n++) {
    vi.advanceTimersByTime(16);
    finger('move', 5, from + ((to - from) * n) / frames);
  }
}

test('a tap is a tap, and brings up the keyboard only when nothing took it', () => {
  finger('down', 5, 5);
  // Less than a line.
  finger('move', 5, 24);
  finger('up', 5, 24);
  expect([acts.tap.mock.calls, acts.scroll.mock.calls]).toEqual([[[5, 24]], []]);
  expect(lifts()).toBe(true);
  acts.tap.mockReturnValueOnce(true);
  finger('down', 5, 5);
  finger('up', 5, 5);
  expect(lifts()).toBe(false);
  finger('down', 5, 5, 1, 'mouse');
  finger('up', 5, 5, 1, 'mouse');
  expect(acts.tap).toHaveBeenCalledTimes(2);
});

test('what was under the finger stays under it, whatever the size of the letters', () => {
  for (const line of [10, 20, 60]) {
    acts.scroll.mockClear();
    acts.line.mockReturnValue(line);
    glides(400, 100, 30);
    expect(lines()).toBe(300 / line);
    finger('cancel', 5, 100);
  }
});

test('it runs on as far as a list of the phone does, and a new touch stops it without being a tap', () => {
  glides(400, 200, 10);
  expect(lines()).toBe(10);
  finger('up', 5, 200);
  expect(lifts()).toBe(false);
  vi.advanceTimersByTime(10_000);
  // 1.25 pixels a millisecond go on for 625, which is 31 lines, and the last one is left out.
  expect(lines() - 10).toBeGreaterThanOrEqual(29);
  expect(lines() - 10).toBeLessThanOrEqual(31);

  acts.scroll.mockClear();
  glides(400, 200, 10);
  finger('up', 5, 200);
  vi.advanceTimersByTime(200);
  const soFar = lines();
  finger('down', 5, 50);
  vi.advanceTimersByTime(1000);
  finger('up', 5, 50);
  expect(lines()).toBe(soFar);
  expect(acts.tap).not.toHaveBeenCalled();
  expect(acts.hold).not.toHaveBeenCalled();
});

test('a page that hung sees a leap, and still no frame passes more than half a window', () => {
  finger('down', 5, 500);
  vi.advanceTimersByTime(1);
  finger('move', 5, 0);
  finger('up', 5, 0);
  acts.scroll.mockClear();
  vi.advanceTimersByTime(17);
  expect(lines()).toBeGreaterThan(0);
  expect(lines()).toBeLessThanOrEqual(600 / 2 / 20);
});

test('one that rests before it leaves does not run on', () => {
  glides(400, 100, 10);
  vi.advanceTimersByTime(100);
  finger('up', 5, 100);
  vi.advanceTimersByTime(1000);
  expect(lines()).toBe(15);
});

test('one that stays selects and goes on selecting; two change the size and do not scroll', () => {
  finger('down', 5, 5);
  vi.runOnlyPendingTimers();
  finger('move', 50, 60);
  finger('up', 50, 60);
  expect([acts.hold.mock.calls, acts.extend.mock.calls]).toEqual([[[5, 5]], [[50, 60]]]);
  expect(lifts()).toBe(false);

  finger('down', 0, 0, 1);
  finger('down', 100, 0, 2);
  finger('move', 150, 0, 2);
  finger('up', 150, 0, 2);
  finger('move', 0, 90, 1);
  finger('up', 0, 90, 1);
  expect(acts.pinch.mock.calls).toEqual([[1], [1.5]]);
  expect(acts.tap).not.toHaveBeenCalled();
});

test('where the system tells of a long press, its time counts and not ours', () => {
  const asks = () => place.dispatchEvent(new Event('contextmenu', { cancelable: true }));
  finger('down', 5, 5);
  expect(asks()).toBe(false);
  expect(acts.hold).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2000);
  finger('up', 5, 5);
  expect(acts.hold).toHaveBeenCalledTimes(1);
  // Of a mouse, or while it scrolls, it is not ours.
  expect(asks()).toBe(true);
  glides(400, 100, 5);
  asks();
  expect(acts.hold).toHaveBeenCalledTimes(1);
});
