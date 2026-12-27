import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import { openRpc, type Request } from '../rpc.ts';

function line(hear: { asked?: (request: Request) => void; news?: (method: string, params: unknown) => void } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const written: Record<string, unknown>[] = [];
  let rest = '';
  input.setEncoding('utf8').on('data', (piece: string) => {
    const lines = (rest + piece).split('\n');
    rest = lines.pop()!;
    written.push(...lines.map((text) => JSON.parse(text)));
  });
  const rpc = openRpc({ input, output }, { asked: hear.asked ?? (() => {}), news: hear.news ?? (() => {}) });
  return { rpc, output, written, say: (message: unknown) => output.write(`${JSON.stringify(message)}\n`) };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('an answer finds its request, whatever the order', async () => {
  const { rpc, written, say } = line();
  const first = rpc.request('a', { x: 1 });
  const second = rpc.request('b', {});
  await settled();
  assert.deepEqual(written.map(({ method, params }) => ({ method, params })), [{ method: 'a', params: { x: 1 } }, { method: 'b', params: {} }]);
  say({ id: written[1]!.id, result: 'two' });
  say({ id: written[0]!.id, result: 'one' });
  assert.deepEqual(await Promise.all([first, second]), ['one', 'two']);
});

test('a request of the other side with an id of ours is no answer', async () => {
  const asked: Request[] = [];
  const { rpc, written, say } = line({ asked: (request) => asked.push(request) });
  const ours = rpc.request('a', {});
  await settled();
  say({ id: written[0]!.id, method: 'may-i', params: { y: 2 } });
  say({ id: written[0]!.id, result: 'mine' });
  assert.equal(await ours, 'mine');
  assert.deepEqual(asked, [{ id: written[0]!.id, method: 'may-i', params: { y: 2 } }]);
});

test('letters cut in two, lines cut in two, line separators inside a text and lines that are no JSON', async () => {
  const news: unknown[] = [];
  const { output } = line({ news: (method, params) => news.push([method, params]) });
  const text = 'Crème brûlée 🪵\u2028done';
  for (const byte of Buffer.from(`no JSON\n\n42\nnull\n${JSON.stringify({ method: 'n', params: { text } })}\r\n`)) output.write(Buffer.from([byte]));
  await settled();
  assert.deepEqual(news, [['n', { text }]]);
});

test('an error is thrown with its code and words', async () => {
  const { rpc, written, say } = line();
  const asked = rpc.request('a', {});
  await settled();
  say({ id: written[0]!.id, error: { code: -32600, message: 'thread has an active writer' } });
  await assert.rejects(asked, { code: -32600, message: 'thread has an active writer' });
});

test('when the line is closed, what waits is refused, and what comes later too', async () => {
  const { rpc } = line();
  const waits = rpc.request('a', {});
  rpc.end(new Error('gone'));
  await assert.rejects(waits, /gone/);
  await assert.rejects(rpc.request('b', {}), /gone/);
  rpc.answer(1, {});
});

test('a request nobody answers ends by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { rpc } = line();
  const waits = rpc.request('slow', {}, 1_000);
  t.mock.timers.tick(1_000);
  await assert.rejects(waits, /slow.*1 s/);
});
