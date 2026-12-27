import { expect, test } from 'vitest';
import { readDiff } from '../diff.ts';

test('lines carry the numbers of their side, and what is left out is counted', () => {
  expect(readDiff('@@ -11,3 +11,3 @@\n let last\n-const A = 10\n+const A = 60\n@@ -20 +20,2 @@\n x\n+y\n\\ No newline at end of file')).toEqual([
    { kind: 'skip', count: 10 },
    { kind: 'same', at: 11, text: 'let last' },
    { kind: 'minus', at: 12, text: 'const A = 10', changed: [10, 12] },
    { kind: 'plus', at: 12, text: 'const A = 60', changed: [10, 12] },
    { kind: 'skip', count: 7 },
    { kind: 'same', at: 20, text: 'x' },
    { kind: 'plus', at: 21, text: 'y' },
  ]);
});

test('a sign that is not seen is written out, and marked where it stands then', () => {
  const [, after] = readDiff('@@ -1 +1 @@\n-call(one, two)\n+call(one, \u200btwo)\u202e') as { text: string; changed: [number, number] }[];
  expect([after!.text, after!.text.slice(...after!.changed)]).toEqual(['call(one, ⟨200B⟩two)⟨202E⟩', '⟨200B⟩two)⟨202E⟩']);
});

test('a new file begins at its first line', () => {
  expect(readDiff('@@ -0,0 +1,2 @@\n+a\n+b')).toEqual([{ kind: 'plus', at: 1, text: 'a' }, { kind: 'plus', at: 2, text: 'b' }]);
});

test('inside a line whole words are marked, and nothing when hardly anything stayed', () => {
  const changed = (a: string, b: string) => readDiff(`@@ -1 +1 @@\n-${a}\n+${b}`).map((row) => (row.kind !== 'skip' && row.changed ? row.text.slice(...row.changed) : null));
  expect(changed('  draw(ctx, now)', '  draw(ctx, now, fade)')).toEqual([null, ', fade']);
  expect(changed('const REST = 10_000', 'const REST = 60_000')).toEqual(['10_000', '60_000']);
  expect(changed('return a', 'throw new Error(b)')).toEqual([null, null]);
});
