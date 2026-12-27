import { expect, test } from 'vitest';
import { fitted, moved, toPage, toScreen, touch, untouched, zoomed, type Done, type Finger, type View } from '../point.ts';

const wide = fitted({ width: 500, height: 500 }, { width: 1000, height: 500 });

test('a page that fits stands in the middle, and a place goes there and back', () => {
  expect(wide.corner).toEqual({ x: 0, y: 125 });
  expect(toPage(wide, { x: 250, y: 250 })).toEqual({ x: 500, y: 250 });
  expect(toPage(wide, { x: 250, y: 124 })).toBeNull();
  expect(toPage(wide, { x: 500, y: 250 })).toBeNull();
  expect(toScreen(wide, { x: 500, y: 250, width: 100, height: 20 })).toEqual({ x: 250, y: 250, width: 50, height: 10 });
});

test('what is under the fingers stays there while it comes nearer, and no gap opens at an edge', () => {
  const at = { x: 200, y: 250 };
  const near = zoomed(wide, 3, at);
  const [before, after] = [toPage(wide, at)!, toPage(near, at)!];
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
  for (const view of [moved(near, 9999, 9999), moved(near, -9999, -9999), zoomed(near, 1.2, { x: 0, y: 0 })]) {
    const { x, y, width, height } = toScreen(view, { x: 0, y: 0, ...view.page });
    expect(x).toBeLessThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(0);
    expect(x + width).toBeGreaterThanOrEqual(500 - 1e-9);
    expect(y + height).toBeGreaterThanOrEqual(500 - 1e-9);
  }
  expect(zoomed(near, 0.01, at)).toEqual(wide);
  expect(zoomed(near, 100, at).zoom).toBe(5);
});

/** Fingers one after the other; each step is all fingers that touch. */
function play(view: View, ...steps: ([x: number, y: number, id?: number][] | 'canceled')[]) {
  let now = untouched;
  const done: Done[] = [];
  for (const step of steps) {
    const fingers: Finger[] = step === 'canceled' ? [] : step.map(([x, y, id = 1]) => ({ x, y, id }));
    const next = touch(now, view, fingers, step === 'canceled');
    now = next.now;
    view = next.view;
    done.push(...next.done);
  }
  return { view, done };
}

test('a finger that stands still presses where it came down', () => {
  expect(play(wide, [[250, 250]], [[254, 253]], []).done).toEqual([
    { type: 'press', down: true, x: 500, y: 250 },
    { type: 'press', down: false, x: 500, y: 250 },
  ]);
  expect(play(wide, [[250, 10]], []).done).toEqual([]);
  expect(play(wide, [[250, 250]], 'canceled').done).toEqual([]);
});

test('a finger that moves scrolls the page by as much as it moved, and presses nothing', () => {
  const { done, view } = play(wide, [[250, 300]], [[250, 295]], [[250, 270]], [[240, 270]], []);
  expect(done).toEqual([
    { type: 'wheel', x: 500, y: 350, dx: 0, dy: 60 },
    { type: 'wheel', x: 500, y: 350, dx: 20, dy: 0 },
  ]);
  expect(view).toEqual(wide);
});

test('two fingers bring the picture nearer and mean nothing on the page, also when one is lifted first', () => {
  const { done, view } = play(wide, [[200, 250]], [[200, 250], [300, 250, 2]], [[150, 250], [350, 250, 2]], [[150, 250]], [[150, 200]], []);
  expect(done).toEqual([]);
  expect(view.zoom).toBe(2);
  expect(toPage(view, { x: 250, y: 250 })).toEqual({ x: 500, y: 250 });
  expect(play(wide, [[200, 250], [300, 250, 2]], [[200, 250], [300, 250, 2], [300, 300, 3]], [[100, 250], [400, 250, 2]], []).view).toEqual(wide);
});
