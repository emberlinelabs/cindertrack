import { expect, test } from 'vitest';
import { graphOf } from '../graph.ts';

const commits = (...lines: string[]) => lines.map((line) => {
  const [id, ...parents] = line.split(' ');
  return { id: id!, parents };
});

test('one line needs no picture, not even with an end that is not loaded yet', () => {
  expect(graphOf(commits('c b', 'b a', 'a'))).toBeNull();
  expect(graphOf(commits('c b', 'b x'))).toBeNull();
  expect(graphOf([])).toBeNull();
});

test('a merge opens a column, which goes by the commits of the other side and ends where both parted', () => {
  // m brought f2 and f1, which began at a; b was made meanwhile.
  const graph = graphOf(commits('m b f2', 'b a', 'f2 f1', 'f1 a', 'a'))!;
  expect(graph.columns).toBe(2);
  expect(graph.rows).toEqual([
    { at: 0, isMerge: true, by: [], up: [], down: [0, 1] },
    { at: 0, isMerge: false, by: [1], up: [0], down: [0] },
    { at: 1, isMerge: false, by: [0], up: [1], down: [1] },
    // Its parent is awaited in the first column already: its own line goes over there and ends.
    { at: 1, isMerge: false, by: [0], up: [1], down: [0] },
    { at: 0, isMerge: false, by: [], up: [0], down: [] },
  ]);
});

test('a column that is free is used again, and a merge of three has three', () => {
  const graph = graphOf(commits('m a b c', 'c a', 'b a', 'a z', 'z y x', 'x y', 'y'))!;
  expect(graph.columns).toBe(3);
  expect(graph.rows[0]!.down).toEqual([0, 1, 2]);
  expect(graph.rows[4]).toEqual({ at: 0, isMerge: true, by: [], up: [0], down: [0, 1] });
});
