import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { openHouse, type House } from './house.ts';

let house: House;
before(async () => void (house = await openHouse()));
after(() => house.close());

/** Every route with a way to call it. `:id` is no device and no chat, so nothing is changed. */
const calls = () => house.door.routes.map((route) => ({ ...route, where: route.path.replace(':id', 'nobody') }));
/** What they answer to a stranger who sends nothing. */
const open: Record<string, number> = { '/api/pair': 400, '/api/door': 200 };

test('a stranger gets 401 everywhere but at /health, /api/pair and /api/door', async () => {
  assert.ok(calls().length >= 9);
  for (const { method, where } of [...calls(), { method: 'GET', where: '/api/nothing' }, { method: 'POST', where: '/api' }]) {
    const { status, body } = await house.ask(where, { method });
    assert.equal(status, open[where] ?? 401, `${method} ${where}`);
    if (where === '/api/door') assert.deepEqual(Object.keys(body), ['door', 'now', 'program'], 'nothing about anybody');
    if (status === 401) assert.equal(body.error.code, 'signed-out');
  }
  assert.deepEqual((await house.ask('/health')).body, { ok: true, name: 'cindertrack' });
});

test('a token that was taken off, or never was one, opens nothing', async () => {
  const { id, token } = await house.pair();
  assert.equal((await house.ask('/api/devices', { token })).status, 200);
  house.store.devices.remove(id);
  for (const dead of [token, 'nonsense', house.store.devices.list()[0]?.tokenHash ?? 'x']) {
    for (const { method, where } of calls().filter((call) => !open[call.where]))
      assert.equal((await house.ask(where, { method, token: dead })).status, 401, `${method} ${where}`);
  }
});

test('a foreign page is refused on every route before its token is looked at', async () => {
  const { token } = await house.pair();
  const foreign: Record<string, string>[] = [
    { origin: 'https://evil.example' },
    { origin: `http://127.0.0.1:${house.port + 1}` },
    { origin: `https://127.0.0.1:${house.port}` },
    { origin: 'null' },
    { host: 'evil.example' },
    { host: `evil.example:${house.port}` },
    { host: '127.0.0.1' },
    { host: `127.0.0.1:${house.port}@evil.example` },
    { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
    { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
  ];
  for (const { method, where } of [...calls(), { method: 'GET', where: '/health' }, { method: 'GET', where: '/' }]) {
    for (const headers of foreign) {
      const { status, body } = await house.ask(where, { method, token, headers });
      assert.equal(status, 403, `${method} ${where} ${JSON.stringify(headers)}`);
      assert.equal(body.error.code, 'foreign-address');
    }
  }
  assert.match((await house.ask('/', { headers: { host: 'my.example' } })).body.error.text, /"my\.example".*CINDERTRACK_ADDRESSES/);
});

test('a project nobody has, or that was taken off the list, is a 404 on every route that names one', async () => {
  const { token } = await house.pair();
  house.store.projects.add({ id: 'off', name: 'Off', path: '/off', missing: false });
  house.store.shown.setOff('off', 1);
  const inBody: Record<string, unknown> = { '/api/settings': { set: {} }, '/api/projects/:id': { name: 'x' }, '/api/projects/:id/trust': { ids: ['x'], yes: true } };
  const byPath = house.door.routes.filter((route) => route.path.startsWith('/api/projects/:id') && !route.path.includes('/files/') && route.path !== '/api/projects/:id/back');
  const byQuery = house.door.routes.filter(({ method, path }) => method === 'GET' && ['/api/agents', '/api/settings', '/api/find'].includes(path));
  const byBody = house.door.routes.filter(({ method, path }) => method === 'POST' && path === '/api/settings');
  assert.deepEqual([byPath.length > 40, byQuery.length, byBody.length], [true, 3, 1]);
  // This one brings back what was taken off.
  assert.equal((await house.ask('/api/projects/nobody/back', { method: 'POST', token, body: {} })).status, 404);
  for (const id of ['nobody', 'off']) {
    for (const { method, path } of byPath) assert.equal((await house.ask(path.replace(':id', id).replace(/:\w+/g, 'x'), { method, token, ...(method === 'POST' && { body: inBody[path] ?? {} }) })).status, 404, `${method} ${path}`);
    for (const { path } of byQuery) assert.equal((await house.ask(`${path}?project=${id}&words=some`, { token })).status, 404, path);
    for (const { path } of byBody) assert.equal((await house.ask(path, { method: 'POST', token, body: { project: id } })).status, 404, path);
  }
});

test('the names of this computer are let near, and so is a link that is followed from elsewhere', async () => {
  for (const name of ['127.0.0.1', 'localhost', '[::1]']) {
    const at = `${name}:${house.port}`;
    assert.equal((await house.ask('/health', { headers: { host: at, origin: `http://${at}` } })).status, 200, name);
  }
  const followed = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  assert.equal((await house.ask('/', { headers: followed })).status, 200);
});

test('the page: any address gives it and nothing keeps it; assets are kept for good, a missing one is a 404', async () => {
  for (const where of ['/', '/chats/abc', '/index.html', '/..%2fstore.db', '/../store.db']) {
    const { status, headers, body } = await house.ask(where);
    assert.deepEqual([status, headers['cache-control'], body], [200, 'no-store', '<title>The page</title>'], where);
  }
  const asset = await house.ask('/assets/app-1a2b.js');
  assert.deepEqual([asset.status, asset.headers['content-type']], [200, 'text/javascript']);
  assert.match(asset.headers['cache-control']!, /immutable/);
  assert.equal((await house.ask('/assets/app-old.js')).status, 404);
  assert.equal((await house.ask('/', { method: 'POST' })).status, 404);
  assert.equal((await house.ask('//')).status, 404, 'an address that cannot be read does not end the core');
});

test('every answer forbids frames, inline scripts, guessing of types and referrers, and allows no other site to read', async () => {
  for (const where of ['/', '/health', '/api/devices', '/assets/app-1a2b.js']) {
    const { headers } = await house.ask(where);
    const policy = String(headers['content-security-policy']);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.doesNotMatch(policy.match(/(script|default)-src[^;]*/g)!.join(), /unsafe|\*/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['access-control-allow-origin'], undefined);
  }
});

test('older rows come in pages, oldest first', async () => {
  const { token } = await house.pair();
  house.addChat('long');
  for (let n = 1; n <= 70; n++) house.tell('long', { type: 'said', itemId: `i${n}`, level: 'info', text: `${n}` });
  const last = (await house.ask('/api/chats/long/items', { token })).body;
  assert.deepEqual([last.items.length, last.items[0].itemId, last.items.at(-1).itemId, last.more], [60, 'i11', 'i70', true]);
  const first = (await house.ask(`/api/chats/long/items?before=${last.items[0].firstSeq}&limit=60`, { token })).body;
  assert.deepEqual([first.items.length, first.items[0].itemId, first.more], [10, 'i1', false]);
  assert.equal((await house.ask('/api/chats/none/items', { token })).status, 404);
  for (const query of ['limit=0', 'limit=201', 'before=x', 'before=-1']) assert.equal((await house.ask(`/api/chats/long/items?${query}`, { token })).status, 400, query);
});

test('a body that is no JSON or too long is refused in words', async () => {
  const { token } = await house.pair();
  assert.equal((await house.ask('/api/devices/x', { method: 'POST', token, body: { name: 5 } })).status, 400);
  const long = await house.ask('/api/pair', { method: 'POST', body: { code: 'x'.repeat(70_000) } });
  assert.deepEqual([long.status, long.body.error.code], [413, 'too-long']);
});

test('a file that lies packed beside itself goes as the browser can take it, else as it is', async (t) => {
  const webFolder = mkdtempSync(path.join(tmpdir(), 'cindertrack-packed-'));
  mkdirSync(path.join(webFolder, 'assets'));
  for (const [name, text] of [['index.html', 'plain page'], ['index.html.gz', 'gz page'], ['assets/a-1.js', 'plain'], ['assets/a-1.js.br', 'br'], ['assets/a-1.js.gz', 'gz'], ['assets/b-1.js', 'alone']]) writeFileSync(path.join(webFolder, name!), text!);
  const its = await openHouse({ webFolder });
  t.after(() => (its.close(), rmSync(webFolder, { recursive: true, force: true })));
  const ask = async (where: string, coding: string) => {
    const { headers, body } = await its.ask(where, { headers: { 'accept-encoding': coding } });
    return [body, headers['content-encoding'], headers['content-type']];
  };
  assert.deepEqual(await ask('/assets/a-1.js', 'gzip, deflate, br'), ['br', 'br', 'text/javascript']);
  assert.deepEqual(await ask('/assets/a-1.js', 'gzip, br;q=0'), ['gz', 'gzip', 'text/javascript']);
  assert.deepEqual(await ask('/assets/a-1.js', ''), ['plain', undefined, 'text/javascript']);
  assert.deepEqual(await ask('/assets/b-1.js', 'br'), ['alone', undefined, 'text/javascript']);
  assert.deepEqual((await ask('/chat/c', 'gzip'))!.slice(0, 2), ['gz page', 'gzip']);
});

test('a long answer goes packed to who can take it, a short one and one for a program as it is', async (t) => {
  const its = await openHouse();
  t.after(its.close);
  const { token } = await its.pair();
  for (let n = 0; n < 40; n++) its.store.projects.add({ id: `p${n}`, name: `Project number ${n}`, path: `/nowhere/${n}`, missing: true });
  const ask = async (where: string, coding: string) => {
    const answer = await fetch(its.address + where, { headers: { authorization: `Bearer ${token}`, 'accept-encoding': coding } });
    return { coding: answer.headers.get('content-encoding'), vary: answer.headers.get('vary'), body: await answer.json() };
  };
  const packed = await ask('/api/projects', 'gzip, br');
  assert.deepEqual([packed.coding, packed.vary], ['gzip', 'accept-encoding']);
  const plain = await ask('/api/projects', 'identity');
  assert.equal(plain.coding, null);
  assert.deepEqual(packed.body, plain.body);
  assert.equal((await ask('/api/nothing', 'gzip')).coding, null);
});
