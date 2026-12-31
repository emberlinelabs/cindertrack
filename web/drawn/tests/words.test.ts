import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { leastTiles, turnRound } from '../board.ts';

test('every word of the board has a tile for each letter on a phone, in every language', () => {
  const folder = path.join(import.meta.dirname, '../../words');
  const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const long = readdirSync(folder).filter((file) => file.endsWith('.json')).flatMap((file) =>
    Object.values(JSON.parse(readFileSync(path.join(folder, file), 'utf8')).drawn.words as Record<string, string>).filter((word) => [...letters.segment(word)].length > leastTiles).map((word) => `${file}: ${word}`));
  expect(long).toEqual([]);
});

test('read from the right, a word begins on the right and a file keeps its name', () => {
  const tiles = [...'קורא ring.tsx 2/8 '].map((char) => ({ char }));
  turnRound(tiles);
  expect(tiles.map(({ char }) => char).join('')).toBe([' ', '2/8', ' ', 'ring.tsx', ' ', ...[...'קורא'].reverse()].join(''));
});
