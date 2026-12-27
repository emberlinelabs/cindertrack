import { expect, test } from 'vitest';
import type { Size } from '../../../protocol/browser.ts';
import { offersFor } from '../address.tsx';
import { read } from '../screen.ts';
import { short, sizeOf } from '../sizes.ts';

const agents: Size = { width: 1280, height: 800, density: 2, phone: false };
const place = (width: number, height: number, more = {}) => ({ box: { width, height }, zoom: 1, dots: 2, isPhone: false, ...more });

test('a page is as large as its place, or as large as what it is tried for, with as many dots as can be seen', () => {
  expect(sizeOf('fit', { size: agents }, place(440.4, 700))).toEqual({ width: 440, height: 700, density: 2, phone: false });
  expect(sizeOf('fit', { size: agents }, place(390, 120, { isPhone: true }))).toEqual({ width: 390, height: 200, density: 1.25, phone: true });
  expect(sizeOf('phone', { size: agents }, place(440, 422))).toEqual({ width: 390, height: 844, density: 1, phone: true });
  expect(sizeOf('desk', { size: agents }, place(640, 800, { zoom: 2 })).density).toBe(2);
  // Of the agent's window only the dots are ours to say.
  expect(sizeOf(null, { size: agents }, place(640, 700))).toEqual({ ...agents, density: 1 });
});

test('an address is written without what goes without saying', () => {
  expect(['about:blank', 'http://localhost:5173/', 'https://example.com/', 'https://example.com/a/', 'http://example.com/', 'http://127.0.0.1:80/x'].map(short)).toEqual(['', 'localhost:5173', 'example.com', 'example.com/a/', 'http://example.com', '127.0.0.1:80/x']);
});

test('the servers of the project lead, and a place that is one of them is not offered twice', () => {
  const servers = [{ address: 'localhost:5173', program: 'vite' }];
  const recent = ['http://localhost:5173/', 'https://example.com/docs'];
  expect(offersFor('', servers, recent).map(({ address }) => address)).toEqual(['localhost:5173', 'https://example.com/docs']);
  expect(offersFor('VITE', servers, recent)).toEqual(servers);
  expect(offersFor('docs', servers, recent).map(({ address }) => address)).toEqual(['https://example.com/docs']);
});

test('a picture comes behind its words', () => {
  const words = new TextEncoder().encode('{"n":3,"width":40,"height":20}');
  const bytes = new Uint8Array(4 + words.length + 2);
  new DataView(bytes.buffer).setUint32(0, words.length);
  bytes.set(words, 4);
  bytes.set([0xff, 0xd8], 4 + words.length);
  const { words: told, jpeg } = read(bytes);
  expect(told).toEqual({ n: 3, width: 40, height: 20 });
  expect([...jpeg]).toEqual([0xff, 0xd8]);
});
