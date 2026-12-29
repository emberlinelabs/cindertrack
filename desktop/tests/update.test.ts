// Fetching a newer version of the app, against a page that answers as GitHub does.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { until } from '../../core/chats/tests/world.ts';
import { updateOn, type Way } from '../update.ts';

const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-newer-app-'));
after(() => rmSync(root, { recursive: true, force: true }));
const sumOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function world(t: TestContext, how: Partial<Way> = {}) {
  const home = mkdtempSync(path.join(root, 'Café '));
  const folder = path.join(home, 'update');
  const newer = Buffer.alloc(300_000, 'new');
  const pages = new Map<string, Buffer | string>();
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url!);
    const page = pages.get(request.url!);
    response.writeHead(page === undefined ? 404 : 200, page === undefined ? {} : { 'content-length': Buffer.byteLength(page) }).end(page);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const out = (version: string, sum = sumOf(newer)) => {
    pages.set(`/releases/download/v${version}/SHA256SUMS.txt`, `${sumOf(Buffer.from('else'))}  Else-${version}.zip\n${sum}  App-${version}.zip\n`);
    pages.set(`/releases/download/v${version}/App-${version}.zip`, newer);
  };
  const taken: string[] = [];
  const clock = { now: 0 };
  const way: Way = { endsWork: false, file: (version) => `App-${version}.zip`, take: async (file) => void taken.push(file), ...how };
  const open = (more: Partial<Parameters<typeof updateOn>[0]> = {}) => updateOn({ ours: '1.2.3', home, way, from: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ask: fetch, say: (key) => key, now: () => clock.now, ...more });
  const comesTo = (update: ReturnType<typeof open>, step: string) => until(`it is ${step}`, () => update.now().next?.step === step);
  return { folder, home, newer, pages, asked, out, taken, clock, open, comesTo };
}

test('a newer version is fetched by itself, checked, and taken with a press', async (t) => {
  const { folder, newer, asked, out, taken, open, comesTo } = await world(t);
  out('1.2.4');
  const update = open();
  assert.deepEqual(update.now(), { byItself: true, endsWork: false, next: null });
  update.hear('1.2.4');
  assert.equal(update.now().next?.step, 'fetching');
  await comesTo(update, 'ready');
  assert.deepEqual(update.now().next, { version: '1.2.4', step: 'ready', share: 1, why: null });
  assert.deepEqual(readdirSync(folder), ['App-1.2.4.zip']);
  assert.deepEqual(readFileSync(path.join(folder, 'App-1.2.4.zip')), newer);
  // Heard again and again, it is fetched once.
  update.hear('1.2.4');
  assert.equal(asked.length, 2);

  await update.wish('restart');
  assert.deepEqual(taken, [path.join(folder, 'App-1.2.4.zip')]);

  // The app was opened again without it: what is there and whole is not fetched a second time.
  const again = open();
  again.hear('1.2.4');
  await comesTo(again, 'ready');
  assert.deepEqual(asked.slice(2), ['/releases/download/v1.2.4/SHA256SUMS.txt']);
});

test('no version but a newer whole one is taken for one', async (t) => {
  const { asked, open } = await world(t);
  const update = open();
  for (const version of [null, '1.2.3', '1.2.2', '1.3.0-beta.1', '../../9.9.9', '9.9.9/..', '']) update.hear(version);
  assert.equal(update.now().next, null);
  assert.equal(asked.length, 0);
});

test('a file that is not the one that was published is thrown away', async (t) => {
  const { folder, out, taken, open, comesTo } = await world(t);
  out('1.2.4', sumOf(Buffer.from('another')));
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'failed');
  assert.equal(update.now().next?.why, 'updateBroken');
  assert.deepEqual(readdirSync(folder), []);
  await update.wish('restart');
  assert.deepEqual(taken, []);
});

test('what failed is tried again after an hour, or with a press', async (t) => {
  const { pages, asked, out, clock, open, comesTo } = await world(t);
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'failed');
  assert.match(update.now().next!.why!, /404/);
  update.hear('1.2.4');
  assert.equal(asked.length, 1);
  clock.now = 3_600_000;
  update.hear('1.2.4');
  await until('it has asked again', () => asked.length === 2);
  await comesTo(update, 'failed');

  // A release without a file for this computer.
  pages.set('/releases/download/v1.2.4/SHA256SUMS.txt', `${sumOf(Buffer.from('else'))}  Else-1.2.4.zip\n`);
  await update.wish('fetch');
  await comesTo(update, 'failed');
  assert.equal(update.now().next?.why, 'updateNone');
  out('1.2.4');
  await update.wish('fetch');
  await comesTo(update, 'ready');
});

test('switched off it only waits for the press, and stays so', async (t) => {
  const { asked, out, open, comesTo } = await world(t);
  out('1.2.4');
  assert.equal((await open().wish('by-hand')).byItself, false);
  const update = open();
  update.hear('1.2.4');
  assert.deepEqual(update.now(), { byItself: false, endsWork: false, next: { version: '1.2.4', step: 'waits', share: 0, why: null } });
  assert.equal(asked.length, 0);
  // Nobody wants to hear of new versions any more.
  update.hear(null);
  assert.equal(update.now().next, null);
  update.hear('1.2.4');
  await update.wish('fetch');
  await comesTo(update, 'ready');
  assert.equal((await update.wish('by-itself')).byItself, true);
  assert.equal(open().now().byItself, true);
});

test('what the system refuses is told, and can be tried again', async (t) => {
  let refuses = true;
  const { out, open, comesTo } = await world(t, { ready: async () => { if (refuses) throw new Error('It lies on a disk that cannot be written to'); }, take: async () => { throw new Error('Not allowed'); } });
  out('1.2.4');
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'failed');
  assert.equal(update.now().next?.why, 'It lies on a disk that cannot be written to');
  refuses = false;
  await update.wish('fetch');
  await comesTo(update, 'ready');
  const { next } = await update.wish('restart');
  assert.deepEqual([next?.step, next?.why], ['failed', 'Not allowed']);
});

test('a line that says nothing any more is not waited for', async (t) => {
  const { out, asked, open, comesTo } = await world(t);
  out('1.2.4');
  const update = open({ silence: 500, ask: async (...given) => {
    const response = await fetch(...given);
    // The first piece, and then nothing.
    return String(given[0]).endsWith('.zip') ? new Response(new ReadableStream({ start: (it) => { it.enqueue(new Uint8Array(9)); given[1]!.signal!.addEventListener('abort', () => it.error(new Error('cut'))); } })) : response;
  } });
  update.hear('1.2.4');
  await comesTo(update, 'failed');
  assert.equal(update.now().next?.why, 'updateSilent');
  assert.equal(asked.length, 2);
});

test('one that comes out while another waits for the press takes its place', async (t) => {
  const { folder, out, taken, open, comesTo } = await world(t);
  out('1.2.4');
  out('1.2.5');
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'ready');
  update.hear('1.2.5');
  await until('the newer one is ready', () => update.now().next?.version === '1.2.5' && update.now().next?.step === 'ready');
  assert.deepEqual(readdirSync(folder), ['App-1.2.5.zip']);
  await update.wish('restart');
  assert.deepEqual(taken, [path.join(folder, 'App-1.2.5.zip')]);
  // Nobody wants to hear of new versions any more.
  update.hear(null);
  assert.equal(update.now().next, null);
});

test('a file that somebody changed while it waited is not taken', async (t) => {
  const { folder, out, taken, open, comesTo } = await world(t);
  out('1.2.4');
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'ready');
  writeFileSync(path.join(folder, 'App-1.2.4.zip'), 'something else');
  const { next } = await update.wish('restart');
  assert.deepEqual([next?.step, next?.why], ['failed', 'updateBroken']);
  assert.deepEqual(taken, []);
  await update.wish('fetch');
  await comesTo(update, 'ready');
});

test('however often it is pressed, it is taken once at a time, with the sum it has to have', async (t) => {
  const given: string[] = [];
  let go = () => {};
  const { newer, out, open, comesTo } = await world(t, { take: (_, sum) => { given.push(sum); return new Promise((done) => (go = done)); } });
  out('1.2.4');
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'ready');
  const first = update.wish('restart');
  await until('the system has it', () => given.length === 1);
  await update.wish('restart');
  update.hear('1.2.5');
  assert.deepEqual(given, [sumOf(newer)]);
  assert.equal(update.now().next?.version, '1.2.4');
  go();
  await first;
});

test('a folder that is none keeps nobody from opening the app', async (t) => {
  const { folder, out, open, comesTo } = await world(t);
  writeFileSync(folder, '');
  out('1.2.4');
  const update = open();
  update.hear('1.2.4');
  await comesTo(update, 'failed');
  assert.ok(update.now().next?.why);
});

test('files of versions that came over are cleared away, a newer one stays', async (t) => {
  const { folder, open } = await world(t);
  mkdirSync(folder);
  for (const name of ['App-1.2.2.zip', 'App-1.2.3.zip', 'App-1.2.4.zip', 'feed.json']) writeFileSync(path.join(folder, name), '');
  open();
  assert.deepEqual(readdirSync(folder), ['App-1.2.4.zip']);
  assert.ok(existsSync(folder));
});
