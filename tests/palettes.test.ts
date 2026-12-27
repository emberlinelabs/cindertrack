import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PaletteSchema } from '../protocol/services.ts';
import { apart, contrast, palettesIn, type Eyes } from './colour.ts';

const read = (file: string) => readFileSync(path.join(import.meta.dirname, '../web/styles', file), 'utf8');
const chosen = read('palettes.css') + read('shape-palettes.css');
const [first, ...others] = palettesIn(read('tokens.css'), chosen);
const all = [first!, ...others];
const atLeast = (found: number, wanted: number, what: string) => assert.ok(found >= wanted, `${what} is ${found.toFixed(3)}, needs ${wanted}`);
const looks = [[0, 'day'], [1, 'night']] as const;

test('every palette that can be chosen is there, sets every name of the first, and nothing but colours', () => {
  assert.deepEqual(all.map(({ id }) => id), PaletteSchema.options);
  const names = Object.keys(first!.own).sort();
  for (const { id, own } of others) assert.deepEqual(Object.keys(own).sort(), names, id);
  // Besides its colours a theme may have corners, a face and a sky of its own.
  const set = [...chosen.matchAll(/(--[\w-]+):\s*([^;]+);/g)].filter(([, name]) => !['--round', '--theme-app', '--theme-talk', '--sky'].includes(name!));
  assert.deepEqual(set.filter(([, , value]) => !/^light-dark\(oklch\([\d. /]+\), oklch\([\d. /]+\)\)$/.test(value!)).map(([, name]) => name), []);
  assert.equal(set.filter(([, name]) => name === '--shade').length, others.length);
});

const eyes: Eyes[] = ['all', 'no-green', 'no-red'];
/** Two names of a palette, and how far apart they lie for the eyes that see the least between them. */
const least = (a: string, b: string, palette: (typeof all)[number]['palette'], look: 0 | 1) => Math.min(...eyes.map((one) => apart(palette[a]![look], palette[b]![look], one)));

test('added and removed are told apart by those who mix up red and green, beside their signs and the bar at the edge', () => {
  for (const { id, palette } of others)
    for (const [look, name] of looks)
      for (const [a, b, far] of [['plus', 'minus', 0.04], ['plus-row', 'minus-row', 0.01], ['plus-word', 'minus-word', 0.02]] as const)
        atLeast(least(a, b, palette, look), far, `${id}, ${name}: ${a} and ${b}`);
});

test('what burns is not taken for what failed', () => {
  for (const { id, palette } of all)
    for (const [look, name] of looks) {
      // The accent is the theme's own, green or rose as well: what failed always has its cross and its word beside the colour.
      atLeast(apart(palette.fire![look], palette.minus![look]), 0.058, `${id}, ${name}: fire`);
      atLeast(apart(palette['fire-text']![look], palette.minus![look]), 0.05, `${id}, ${name}: fire-text`);
    }
});

test('what is chosen among a few stands out of the others', () => {
  // The part that shows it takes these two by day, and those by night.
  for (const { id, palette } of all)
    for (const [look, around, chosen] of [[0, 'raised', 'over'], [1, 'low', 'lift']] as const)
      atLeast(apart(palette[around]![look], palette[chosen]![look]), 0.027, `${id}: ${chosen} on ${around}`);
});

test('a sheet is seen on the coal, and a line at work among the others', () => {
  for (const { id, palette } of all)
    for (const [look, name] of looks) {
      // Where both are black or white, the hairline round the sheet has to do it.
      if (apart(palette.low![look], palette.ground![look]) < 0.02) atLeast(contrast(palette.line![look], palette.low![look]), 1.15, `${id}, ${name}: the line round a sheet`);
      atLeast(apart(palette.low![look], palette.glow![look]), 0.02, `${id}, ${name}: glow`);
    }
});
