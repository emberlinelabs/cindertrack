import { expect, test } from 'vitest';
import { followsAfter, isLost, placeAfter, type Row } from '../stay.ts';

const rows = (heights: Record<string, number>): Row[] => Object.entries(heights).map(([id, height]) => ({ id, height }));
const three = rows({ a: 100, b: 100, c: 100 });

test('at the end it follows what grows and what comes', () => {
  expect(placeAfter({ before: three, after: rows({ a: 100, b: 100, c: 250, d: 50 }), top: 200, view: 100, follows: true })).toBe(400);
  // The message box grew and took height.
  expect(placeAfter({ before: three, after: three, top: 200, view: 60, follows: true })).toBe(240);
});

test('further up nothing moves when rows come, grow below or are put before', () => {
  const reads = { before: three, top: 130, view: 100, follows: false };
  expect(placeAfter({ ...reads, after: rows({ a: 100, b: 100, c: 900, d: 50 }) })).toBe(130);
  expect(placeAfter({ ...reads, after: rows({ x: 500, y: 20, a: 100, b: 100, c: 100 }) })).toBe(650);
  expect(placeAfter({ ...reads, after: rows({ a: 40, b: 100, c: 100 }) })).toBe(70);
  expect(placeAfter({ ...reads, after: three, view: 60 })).toBe(130);
});

test('a turn that folds while it is read: what stays of the view stays in its place', () => {
  const before = rows({ ask: 50, r1: 300, r2: 300, r3: 300, answer: 200, next: 400 });
  const after = rows({ ask: 50, line: 30, answer: 200, next: 400 });
  // The answer stood 100 below the edge.
  expect(placeAfter({ before, after, top: 850, view: 400, follows: false })).toBe(0);
  expect(placeAfter({ before, after, top: 960, view: 200, follows: false })).toBe(90);
  // Only hidden rows were in view: then its line is, where they began.
  expect(placeAfter({ before, after, top: 400, view: 200, follows: false })).toBe(50);
});

test('a row that got shorter than the place in it is seen at its end', () => {
  expect(placeAfter({ before: rows({ a: 1000, b: 500 }), after: rows({ a: 200, b: 500 }), top: 700, view: 200, follows: false })).toBe(200);
});

test('a line that was pressed stays where it is, whatever opens or folds around it', () => {
  const folded = rows({ ask: 500, line: 30, answer: 200, next: 900 });
  const opened = rows({ ask: 500, line: 30, r1: 400, r2: 400, answer: 200, next: 900 });
  const press = (before: Row[], after: Row[], top: number, follows = false) => placeAfter({ before, after, top, view: 300, follows, holds: 'line' });
  expect([press(folded, opened, 450), press(opened, folded, 450)]).toEqual([450, 450]);
  // Also for who was at the end: opening something is reading it.
  expect(press(folded, opened, 1330, true)).toBe(1330);
});

test('the place is always one that there is', () => {
  expect(placeAfter({ before: three, after: rows({ a: 20 }), top: 200, view: 100, follows: true })).toBe(0);
  expect(placeAfter({ before: three, after: rows({ x: 100, y: 100 }), top: 250, view: 100, follows: false })).toBe(100);
  expect(placeAfter({ before: [], after: three, top: 0, view: 100, follows: false })).toBe(0);
});

const at = (top: number, height = 1000, view = 200) => ({ top, height, view });

test('moving up, even a little, leaves the end; coming back to it follows again', () => {
  expect(followsAfter(true, at(800), at(797))).toBe(false);
  expect(followsAfter(false, at(797), at(700))).toBe(false);
  expect(followsAfter(false, at(600), at(700))).toBe(false);
  expect(followsAfter(false, at(600), at(720))).toBe(true);
  // A small box: 32 instead of 80.
  expect(followsAfter(false, at(600), at(720), 32)).toBe(false);
  expect(followsAfter(false, at(600), at(768), 32)).toBe(true);
  expect(followsAfter(false, at(720), at(720))).toBe(false);
});

test('what the page does itself is no hand: growing, shrinking, a smaller view, the bounce at the end', () => {
  expect(followsAfter(true, at(800), at(800, 5000))).toBe(true);
  expect(followsAfter(true, at(800), at(300, 500))).toBe(true);
  expect(followsAfter(true, at(800), at(800, 1000, 100))).toBe(true);
  expect(followsAfter(true, at(800), at(700, 1000, 300))).toBe(true);
  expect(followsAfter(true, at(840), at(815))).toBe(true);
  expect(followsAfter(true, at(815), at(800))).toBe(true);
  expect(followsAfter(true, at(800), at(799.5))).toBe(true);
  // A reader further up is not made to follow because the text got shorter.
  expect(followsAfter(false, at(500), at(300, 500))).toBe(false);
});

test('lost is who was in rows of which none is there, whatever stands further down', () => {
  const rows = (...ids: string[]) => ids.map((id) => ({ id, height: 100 }));
  const before = rows('a', 'b', 'c', 'd', 'e');
  expect(isLost({ before, after: rows('b', 'z'), top: 210, view: 100 })).toBe(false);
  expect(isLost({ before, after: rows('d', 'z'), top: 210, view: 100 })).toBe(false);
  expect(isLost({ before, after: rows('e', 'z'), top: 210, view: 100 })).toBe(true);
  expect(isLost({ before: [], after: rows('e'), top: 0, view: 100 })).toBe(false);
});
