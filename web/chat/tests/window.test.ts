import { expect, test } from 'vitest';
import { rowAt, sectionsOf, startsOf, windowOf, type Span } from '../window.ts';

test('only what is in view and a little more is drawn, wherever one stands', () => {
  const starts = startsOf(Array.from({ length: 5000 }, () => 30));
  expect(windowOf(starts, 0, 900, 300)).toEqual({ from: 0, to: 41 });
  expect(windowOf(starts, 60_000, 900, 300)).toEqual({ from: 1990, to: 2041 });
  expect(windowOf(starts, 5000 * 30 - 900, 900, 300)).toEqual({ from: 4960, to: 5000 });
});

test('rows of all heights, also none, and an empty list', () => {
  const starts = startsOf([10, 0, 100, 5]);
  expect([...starts]).toEqual([0, 10, 10, 110, 115]);
  expect([-5, 0, 9, 10, 109, 110, 999].map((place) => rowAt(starts, place))).toEqual([0, 0, 0, 2, 2, 3, 3]);
  expect(windowOf(startsOf([]), 0, 500)).toEqual({ from: 0, to: 0 });
});

test('a turn that is read from its middle on is drawn with its head and the room of what is missing', () => {
  // One row over all, two turns of ten rows whose second one is what was asked, and one row under all.
  const starts = startsOf(Array.from({ length: 22 }, () => 10));
  const spans: Span[] = [{ id: 'a', start: 1, end: 11, head: 2 }, { id: 'b', start: 11, end: 21, head: 12 }];
  expect(sectionsOf({ starts, from: 5, to: 14 }, spans)).toEqual({
    top: 20,
    sections: [
      { span: spans[0], hasFarHead: true, before: 20, from: 5, to: 11, after: 0 },
      { span: spans[1], hasFarHead: false, before: 0, from: 11, to: 14, after: 70 },
    ],
    bottom: 10,
  });
  expect(sectionsOf({ starts, from: 0, to: 22 }, spans)).toMatchObject({ top: 0, bottom: 0 });
  expect(sectionsOf({ starts, from: 0, to: 2 }, [])).toEqual({ top: 0, sections: [], bottom: 200 });
  for (let from = 0; from < 22; from++) {
    const { top, sections, bottom } = sectionsOf({ starts, from, to: 22 }, spans);
    const drawn = sections.reduce((sum, one) => sum + one.before + one.after + 10 * (one.to - one.from + (one.hasFarHead ? 1 : 0)), 0);
    const others = [0, 21].filter((row) => row >= from).length * 10;
    expect(top + drawn + others + bottom, `from ${from}`).toBe(220);
  }
});
