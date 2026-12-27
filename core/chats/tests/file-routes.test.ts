import { mostAttached } from '../../../protocol/events.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { createDoor } from '../../door.ts';
import { folderOf, portsOf } from '../../live/from-store.ts';
import { keysIn } from '../../push/keys.ts';
import { createShells } from '../../shells/shells.ts';
import { chatFileRoutes } from '../file-routes.ts';
import { message, openWorld } from './world.ts';

async function openDoor(t: TestContext) {
  const world = await openWorld(t, {});
  const { core, store, home } = world;
  const http = createServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address() as AddressInfo;
  const shells = createShells({ home: home, folderOf: folderOf(store), agentsMayRead: () => false });
  const door = createDoor({ http, ports: portsOf(store, { act: async () => {}, goalLines: () => [] }), keys: keysIn(home), shells, home, more: { routes: [...chatFileRoutes(core), ...core.asides] } });
  t.after(() => {
    door.close();
    http.closeAllConnections();
  });
  const at = `http://127.0.0.1:${port}`;
  const paired = await fetch(`${at}/api/pair`, { method: 'POST', body: JSON.stringify({ code: door.linkIn().split('#in=')[1], name: 'phone' }) });
  const { token } = await paired.json() as { token: string };
  const ask = (where: string, more: RequestInit = {}) => fetch(at + where, { ...more, headers: { authorization: `Bearer ${token}` } });
  return { ...world, ask };
}

test('a file goes in as bytes, is seen again, and can go with a message', async (t) => {
  const { ask, act, begin, line, turns } = await openDoor(t);
  const bytes = new Uint8Array(200_000).fill(7);
  const chatId = await begin('hello');
  await turns(chatId, 1);
  const kept = await ask(`/api/chats/${chatId}/files?name=${encodeURIComponent('Café screen.PNG')}&mime=image/png`, { method: 'POST', body: bytes });
  assert.equal(kept.status, 200);
  const file = await kept.json() as { name: string; mime: string; path: string; bytes: number };
  assert.deepEqual([file.name, file.mime, file.bytes], ['Café screen.PNG', 'image/png', 200_000]);
  const seen = await ask(`/api/chats/${chatId}/files/${path.basename(file.path)}`);
  assert.equal(seen.headers.get('content-type'), 'image/png');
  assert.match(seen.headers.get('content-security-policy')!, /sandbox/);
  assert.deepEqual(new Uint8Array(await seen.arrayBuffer()), bytes);
  await act({ type: 'draft', chatId, text: 'half', files: [file] });
  assert.deepEqual(line(chatId).draft!.files, [file]);
  await act({ type: 'send', chatId, message: { ...message('look'), files: [file] } });

  const page = await (await ask(`/api/chats/${chatId}/files?name=a.html`, { method: 'POST', body: '<script>' })).json() as { path: string };
  const saved = await ask(`/api/chats/${chatId}/files/${path.basename(page.path)}`);
  assert.deepEqual([saved.headers.get('content-type'), saved.headers.get('content-disposition')], ['application/octet-stream', 'attachment']);
});

test('no way out of the folder of files, and nothing too large', async (t) => {
  const { ask } = await openDoor(t);
  for (const where of ['/api/chats/aaaaaaaaaaaa/files/..%2f..%2fcindertrack.db', '/api/chats/..%2f/files/cindertrack.db', '/api/chats/aaaaaaaaaaaa/files/aaaaaaaaaaaa.png'])
    assert.equal((await ask(where)).status, 404, where);
  assert.equal((await ask('/api/chats/not-ours/files?name=a.png', { method: 'POST', body: 'x' })).status, 400);
  assert.equal((await ask('/api/chats/aaaaaaaaaaaa/files?name=', { method: 'POST', body: 'x' })).status, 400);
  assert.equal((await ask('/api/chats/aaaaaaaaaaaa/files?name=a', { method: 'POST', body: new Uint8Array(mostAttached.bytes + 1) })).status, 413);
});

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

test('another chat goes along as a file: its last words, and what was asked and answered, newest first', async (t) => {
  const { ask, begin, send, turns, store } = await openDoor(t);
  const other = await begin('Fix the fire ring');
  await turns(other, 1);
  await send(other, 'and measure again');
  await turns(other, 2);
  store.chats.change(other, { title: 'Café ring: even / no jank' });
  const kept = await (await ask('/api/chats/aaaaaaaaaaaa/mention', json({ chatId: other }))).json() as { name: string; path: string; mime: string };
  assert.deepEqual([kept.name, kept.mime], ['Café ring even no jank.md', 'text/markdown']);
  const text = await (await ask(`/api/chats/aaaaaaaaaaaa/files/${path.basename(kept.path)}`)).text();
  assert.match(text, /^# Chat “Café ring: even \/ no jank”/);
  assert.match(text, /## Last words\n\nand measure again\n/);
  assert.ok(text.indexOf('> and measure again') < text.indexOf('> Fix the fire ring'));
  assert.equal((await ask('/api/chats/aaaaaaaaaaaa/mention', json({ chatId: 'nobody' }))).status, 404);
  assert.equal((await ask('/api/chats/aaaaaaaaaaaa/mention', json({}))).status, 400);
});

test('a draft put aside is there for every device, with its files, and taken up once', async (t) => {
  const { ask } = await openDoor(t);
  const file = await (await ask('/api/chats/bbbbbbbbbbbb/files?name=a.png&mime=image/png', { method: 'POST', body: 'x' })).json() as { path: string };
  const { id } = await (await ask('/api/asides', json({ projectId: 'p', text: 'for later', files: [file] }))).json() as { id: string };
  assert.equal((await ask('/api/asides', json({ projectId: 'p', text: ' ', files: [] }))).status, 400);
  assert.equal((await ask('/api/asides', json({ projectId: 'p', text: 'x', files: [{ ...file, path: '/etc/passwd' }] }))).status, 400);
  const list = async () => ((await (await ask('/api/asides?project=p')).json()) as { asides: { text: string }[] }).asides.map(({ text }) => text);
  assert.deepEqual(await list(), ['for later']);
  const [first, second] = await Promise.all([1, 2].map(() => ask(`/api/asides/${id}/take`, json({}))));
  assert.deepEqual([first!.status, second!.status].sort(), [200, 404]);
  const taken = await (first!.status === 200 ? first! : second!).json() as { files: { path: string }[] };
  assert.notEqual(taken.files[0]!.path, file.path, 'a copy: the chat it was written in may go');
  assert.equal((await ask(`/api/chats/${taken.files[0]!.path.split('/').at(-2)}/files/${path.basename(taken.files[0]!.path)}`)).status, 200);
  assert.deepEqual(await list(), []);
});
