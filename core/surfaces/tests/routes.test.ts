import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { SurfaceAction } from '../../chats/act.ts';
import { filesIn } from '../../chats/files.ts';
import { openHouse, Reader, until } from '../../tests/house.ts';
import type { ServerFrame } from '../../../protocol/wire.ts';
import { createSurfaces, type Surfaces } from '../surfaces.ts';

/** The whole way: tools on one side, HTTP and the live line on the other. */
async function house(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'surfaces-'));
  let surfaces!: Surfaces;
  const all = await openHouse({
    act: (action) => surfaces.act(action as SurfaceAction),
    surfaces(store) {
      surfaces = createSurfaces({
        store,
        goals: { lines: () => [] },
        chats: { canSteer: async () => false, steer: () => {}, send: () => {}, beginGoal: async () => {} },
        files: filesIn(home),
        environment: () => ({ PATH: process.env.PATH, SHELL: '/bin/sh' }),
        language: () => 'en',
        now: () => Date.now(),
      });
      return surfaces;
    },
  });
  t.after(async () => {
    await surfaces.close();
    all.close();
    rmSync(home, { recursive: true, force: true });
  });
  all.addChat('a');
  const put = async (input: Record<string, unknown>) => JSON.parse((await surfaces.put('a', null, input)).text.split('\n')[0]!).surface as string;
  const watch = async (token: string, surfaceId: string) => {
    const reader = all.connect(token, 'a');
    await until(() => reader.of('lists').length > 0);
    reader.send({ type: 'watch-surface', surfaceId, on: true });
    await until(() => reader.of('surface').length > 0);
    return reader;
  };
  const last = (reader: Reader) => reader.of('surface').at(-1)!;
  return { ...all, surfaces, put, watch, last };
}

const addressIn = (frame: Extract<ServerFrame, { type: 'surface' }>) => (frame.body as { address: string }).address;
const framed = { 'sec-fetch-dest': 'iframe' };

test('a page is served to the device it was made for, only in a frame, with a policy without any network', async (t) => {
  const { put, watch, last, pair, ask } = await house(t);
  const [mac, phone] = [await pair('Mac'), await pair('Phone')];
  const id = await put({ title: 'x', page: '<!DOCTYPE html>\n<p>Hello</p>' });
  const reader = await watch(mac.token, id);
  const address = addressIn(last(reader));

  const { status, headers, body } = await ask(address, { token: mac.token, headers: framed });
  assert.deepEqual([status, headers['content-type'], headers['cache-control'], headers['set-cookie']], [200, 'text/html; charset=utf-8', 'no-store', undefined]);
  assert.match(body, /^<!doctype html><script>[^]*window\.surface = [^]*<\/script>\n<p>Hello<\/p>$/);
  const policy = String(headers['content-security-policy']);
  assert.match(policy, /^sandbox allow-scripts; default-src 'none'; /);
  assert.doesNotMatch(policy, /allow-same-origin|allow-popups|allow-top|https?:|\*|connect-src|frame-src/);
  assert.equal(headers['connection-allowlist'], '()');
  for (const wall of ["form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'"]) assert.ok(policy.includes(wall), wall);

  assert.equal((await ask(address, { headers: framed })).status, 401, 'nobody without a sign-in');
  assert.equal((await ask(address, { token: phone.token, headers: framed })).status, 404, 'no other device');
  for (const headers of [{}, { 'sec-fetch-dest': 'document' }] as Record<string, string>[]) assert.equal((await ask(address, { token: mac.token, headers })).status, 403, 'in no window of its own');

  await put({ surface: id, page: '<p>Two</p>' });
  await until(() => addressIn(last(reader)) !== address);
  assert.equal((await ask(address, { token: mac.token, headers: framed })).status, 404, 'an address ends with its version');
  const second = addressIn(last(reader));
  assert.equal((await ask(second, { token: mac.token, headers: framed })).status, 200);
  reader.socket.close();
  await until(() => reader.closed !== null);
  let status2 = 200;
  while (status2 === 200) ({ status: status2 } = await ask(second, { token: mac.token, headers: framed }));
  assert.equal(status2, 404, 'and with the screen that showed it');
});

test('what a page sends in fields is told its frame before it loads', async (t) => {
  const { put, watch, last, pair } = await house(t);
  const { token } = await pair();
  const reader = await watch(token, await put({ title: 'x', page: { height: 320, waiting: ['Counting'], body: '<p>x</p>' } }));
  const { address, ...body } = last(reader).body as { address: string };
  assert.ok(address);
  assert.deepEqual(body, { kind: 'page', height: 320, waiting: ['Counting'] });
});

test('lists name surfaces, two devices see the same, and what one fills stands on the other', async (t) => {
  const { put, watch, last, pair, store } = await house(t);
  const id = await put({ title: 'Form', drawing: { field: 'Name', at: '/name' } });
  const [one, two] = [await watch((await pair()).token, id), await watch((await pair()).token, id)];
  assert.deepEqual(one.of('lists')[0]!.surfaces!.map(({ title, madeBy, version }) => [title, madeBy, version]), [['Form', 'scripted', 1]]);
  one.send({ type: 'do', id: '1', action: { type: 'surface-fill', surfaceId: id, set: { '/name': 'Zoë' } } });
  await until(() => last(two).set?.['/name'] === 'Zoë');
  one.send({ type: 'do', id: '2', action: { type: 'surface-pin', surfaceId: id, pinned: true } });
  await until(() => two.of('lists').at(-1)!.surfaces?.[0]!.pinned === true);
  one.send({ type: 'do', id: '3', action: { type: 'surface-back', surfaceId: id, version: 9 } });
  await until(() => one.of('did').length === 3);
  assert.equal(one.of('did')[2]!.error!.code, 'not-found');
  store.chats.change('a', { title: 'New' });
  await until(() => two.of('lists').at(-1)!.chats.length === 1);
  assert.equal(two.of('lists').at(-1)!.surfaces, undefined, 'left out when none changed');
});

test('a page in the back is nobody who looks; brought to the front, its sources work', async (t) => {
  const { put, watch, last, pair, folder } = await house(t);
  writeFileSync(path.join(folder, 'n.json'), '5');
  const id = await put({ title: 'x', drawing: 'x', sources: { '/n': { file: 'n.json' } } });
  const { token } = await pair();
  const reader = await watch(token, id);
  await until(() => last(reader).set?.['/n'] === 5);
  reader.send({ type: 'visible', visible: false, chatId: null });
  reader.send({ type: 'watch', chatId: 'a', after: null });
  const before = reader.of('rows').length;
  await until(() => reader.of('rows').length > before, 'the core has heard that');
  writeFileSync(path.join(folder, 'n.json'), '6789');
  reader.send({ type: 'visible', visible: true, chatId: null });
  await until(() => last(reader).set?.['/n'] === 6789);
});

test('pictures, versions and what a project has saved are for devices only', async (t) => {
  const { put, watch, last, pair, ask, folder, surfaces } = await house(t);
  writeFileSync(path.join(folder, 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  const id = await put({ title: 'Shot', drawing: { picture: 'a.svg' } });
  await surfaces.act({ type: 'surface-save', surfaceId: id, name: 'shot' });
  const { token } = await pair();
  const reader = await watch(token, id);
  const [picture] = JSON.stringify(last(reader).body).match(/\/api\/surfaces\/[^"]+/)!;
  const its = await ask(picture!, { token });
  assert.deepEqual([its.status, its.headers['content-type']], [200, 'image/svg+xml']);
  assert.match(String(its.headers['content-security-policy']), /^sandbox; default-src 'none'/);
  assert.deepEqual((await ask(`/api/surfaces/${id}/versions`, { token })).body.versions.map(({ version }: { version: number }) => version), [1]);
  assert.deepEqual((await ask('/api/projects/p/surfaces', { token })).body, { surfaces: [{ name: 'shot', title: 'Shot', kind: 'drawing' }] });
  assert.equal((await ask('/api/projects/none/surfaces', { token })).status, 404);
  for (const where of [picture!, `/api/surfaces/${id}/versions`, '/api/projects/p/surfaces']) assert.equal((await ask(where)).status, 401, where);
});

test('one that is written for the first time stands in the lists of a page, and goes when it breaks off', async (t) => {
  const { pair, connect, surfaces, put, store } = await house(t);
  const reader = connect((await pair()).token, 'a');
  await until(() => reader.of('lists').length > 0);
  const lines = () => reader.of('lists').flatMap((frame) => frame.surfaces ?? []);
  const text = JSON.stringify({ title: 'Bench', drawing: 'Now' });
  surfaces.heard('a', { type: 'writing', itemId: 'c1', tool: 'surface_put', at: 0, add: text });
  await until(() => lines().length === 1);
  const { id, title, beingMadeIn } = lines()[0]!;
  assert.deepEqual([title, beingMadeIn], ['Bench', 'c1']);

  // Whoever comes meanwhile is told, too.
  const late = connect((await pair('Late')).token, 'a');
  await until(() => late.of('lists').some((frame) => frame.surfaces?.some((line) => line.id === id)));

  assert.equal(await put(JSON.parse(text)), id);
  await until(() => lines().at(-1)!.beingMadeIn === undefined);
  assert.equal(lines().at(-1)!.id, id);
  assert.ok(!reader.of('lists').some(({ gone }) => gone.includes(id)), 'it was there all the time');

  surfaces.heard('a', { type: 'writing', itemId: 'c2', tool: 'surface_put', at: 0, add: text });
  await until(() => lines().some((line) => line.id !== id));
  const lost = lines().find((line) => line.id !== id)!.id;
  surfaces.heard('a', { type: 'writing', itemId: 'c2', tool: 'surface_put', at: text.length, add: null });
  await until(() => reader.of('lists').some(({ gone }) => gone.includes(lost)));
  assert.deepEqual(store.surfaces.lines().map((line) => line.id), [id]);
});
