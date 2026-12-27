import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PassThrough, Readable, Writable } from 'node:stream';
import { test } from 'node:test';

import { readRecords, writeRecord } from '../wire.ts';

/** What is read when `bytes` come in pieces of `size`. */
async function read(bytes: Buffer, size: number, limit?: number): Promise<unknown[]> {
  const pieces: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) pieces.push(bytes.subarray(at, at + size));
  const got: unknown[] = [];
  const stream = Readable.from(pieces);
  readRecords(stream, (record) => got.push(record), limit);
  await once(stream, 'close');
  return got;
}

test('letters cut in two, U+2028 in a text and CRLF', async () => {
  const records = [{ text: 'Voilà 🌱\u2028line two\u2029' }, { text: 'a\nb' }];
  const bytes = Buffer.from(records.map((record) => JSON.stringify(record)).join('\r\n') + '\n');
  for (const size of [1, 2, 3, 7, bytes.length]) assert.deepEqual(await read(bytes, size), records, `pieces of ${size}`);
});

test('lines that are no record are left out', async () => {
  assert.deepEqual(await read(Buffer.from('an extension prints\n\n42\nnull\n[1]\n{"ok":1}\n'), 5), [{ ok: 1 }]);
});

test('a last line without its end counts when it is whole and is dropped when it is not', async () => {
  assert.deepEqual(await read(Buffer.from('{"a":1}\n{"b":2}'), 4), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(await read(Buffer.from('{"a":1}\n{"b":"ch'), 4), [{ a: 1 }]);
});

test('a line of 20 MB arrives whole; one over the limit is left out and the next is read', async () => {
  const long = { data: 'é'.repeat(10 * 1024 * 1024) };
  assert.deepEqual(await read(Buffer.from(`${JSON.stringify(long)}\n`), 65_536), [long]);
  assert.deepEqual(await read(Buffer.from(`{"a":"${'x'.repeat(100)}"}\n{"b":2}\n`), 9, 50), [{ b: 2 }]);
});

test('a record is written as one line, and a closed pipe is a refusal', async () => {
  const pipe = new PassThrough();
  await writeRecord(pipe, { text: 'a\nb' });
  assert.equal(String(pipe.read()), '{"text":"a\\nb"}\n');
  const closed = new Writable({ write: (_chunk, _encoding, done) => done(new Error('EPIPE')) });
  closed.on('error', () => {});
  await assert.rejects(writeRecord(closed, {}), /EPIPE/);
});
