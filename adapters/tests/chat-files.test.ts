import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';

import { linesAhead, linesBack, openBytes } from '../chat-files.ts';
import { all, freshHome, writeLines } from './outside-help.ts';

test('both ways give the same lines with their places, also where a letter lies across two pieces', async (t) => {
  // Each line is a little longer than a piece, in letters of three bytes, so that the pieces cut through letters.
  const lines = [1, 2, 3].map((n) => ({ n, text: `${'€'.repeat(400_000 + n)}\u2028end` }));
  const file = writeLines(path.join(freshHome(t), 'chat.jsonl'), lines);
  const bytes = await openBytes(file);
  const back = await all(linesBack(bytes, bytes.size));
  assert.deepEqual(back.map(({ value }) => value).reverse(), lines);
  assert.deepEqual(await all(linesAhead(bytes, Infinity)), back.reverse());
  assert.deepEqual((await all(linesBack(bytes, back[2]!.place))).map(({ value }) => value.n), [2, 1]);
  await bytes.close();
});

test('a line that is only half written is left out; an empty file and lines that are no objects do no harm', async (t) => {
  const home = freshHome(t);
  const numbers = async (file: string) => {
    const bytes = await openBytes(file);
    const [back, ahead] = [await all(linesBack(bytes, bytes.size)), await all(linesAhead(bytes, Infinity))].map((lines) => lines.map(({ value }) => value.n));
    await bytes.close();
    return [back, ahead];
  };
  const file = writeLines(path.join(home, 'half.jsonl'), [{ n: 1 }, { n: 2 }], '\n[3]\nnonsense\n{"n":4,"te');
  assert.deepEqual(await numbers(file), [[2, 1], [1, 2]]);
  appendFileSync(file, 'xt":""}\n');
  assert.deepEqual(await numbers(file), [[4, 2, 1], [1, 2, 4]]);
  writeFileSync(path.join(home, 'empty.jsonl'), '');
  assert.deepEqual(await numbers(path.join(home, 'empty.jsonl')), [[], []]);
});

test('a packed file reads like the file itself, and only its beginning when no more is wanted', async (t) => {
  const file = writeLines(path.join(freshHome(t), 'chat.jsonl'), Array.from({ length: 50_000 }, (_, n) => ({ n, text: String(Math.sin(n)) })));
  writeFileSync(`${file}.zst`, zstdCompressSync(readFileSync(file)));
  const [plain, packed, head] = await Promise.all([openBytes(file), openBytes(`${file}.zst`), openBytes(`${file}.zst`, 1000)]);
  assert.deepEqual([packed!.size, packed!.isWhole, head!.isWhole], [plain!.size, true, false]);
  assert.ok(head!.size < plain!.size);
  assert.deepEqual((await all(linesBack(packed!, packed!.size))).slice(0, 3), (await all(linesBack(plain!, plain!.size))).slice(0, 3));
  await plain!.close();
});
