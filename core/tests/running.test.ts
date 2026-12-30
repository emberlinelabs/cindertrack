import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { newId } from '../../protocol/ids.ts';
import { RestartSchema, RunningSchema } from '../../protocol/more-settings.ts';
import { processesBelow, signal } from '../../adapters/processes.ts';
import { endRunners } from '../chats/tests/world.ts';
import type { Standing } from '../command/standing.ts';
import { endAllIn } from '../living.ts';
import { endOf } from '../log-end.ts';
import { releasesOn, tellNewer } from '../releases.ts';
import { openStore } from '../store/open.ts';
import { Reader, until } from './house.ts';

const isHere = { timeout: 90_000, skip: process.platform === 'win32' };

async function open(t: TestContext) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-running-')));
  const [home, work] = [path.join(folder, 'data'), path.join(folder, 'work')];
  for (const one of [home, work]) mkdirSync(one);
  const script = path.join(folder, 'script.json');
  writeFileSync(script, JSON.stringify({ long: [{ type: 'turn-began', turnId: 'long' }, { step: 'person' }, { step: 'go', file: path.join(folder, 'go') }, { type: 'turn-over', turnId: 'long', how: 'done' }] }));
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
  store.close();
  const env = { ...process.env, HOME: folder, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CINDERTRACK_PORT: '0', CINDERTRACK_HOME: home, CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: script };
  const core = spawn(process.execPath, [path.join(import.meta.dirname, '../main.ts')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => {
    // Where there is a build, the one after the restart is a child of a watcher.
    for (const pid of [core.pid!, ...processesBelow(core.pid!)]) signal(pid, 'SIGKILL');
    await endAllIn(home);
    endRunners(home);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  await once(core.stdout, 'data');
  const note = () => JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8')) as { address: string; secret: string };
  let token = note().secret;
  const ask = async (where: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const answer = await fetch(`${note().address}${where}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return answer.json();
  };
  token = (await ask('/api/pair', { code: (await ask('/api/codes', {})).code })).token;
  return { home, work, core, note, ask, token, running: async () => RunningSchema.parse(await ask('/api/running')) };
}

test('what runs is told with its memory, one agent is ended without the other, and a restart waits until nothing is at work', isHere, async (t) => {
  const { home, work, core, note, ask, token, running } = await open(t);
  const nothing = await running();
  assert.deepEqual([nothing.chats, nothing.shells, nothing.servers], [[], [], []]);
  assert.ok(nothing.core.bytes! > 1e6 && nothing.core.since! <= Date.now());

  const ids = [newId(), newId()];
  const reader = new Reader(Number(new URL(note().address).port), token, ids[0]!, null);
  await until(() => reader.of('lists').length > 0);
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  for (const chatId of ids) reader.send({ type: 'do', id: newId(), action: { type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: { id: newId(), text: 'long', files: [] }, ownFolder: false } });
  const server = spawn(process.execPath, ['-e', "process.getBuiltinModule('net').createServer().listen(0, '127.0.0.1', () => console.log('on'))"], { cwd: work, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
  t.after(() => server.kill('SIGKILL'));
  await once(server.stdout, 'data');
  const shell = await ask('/api/shells', { projectId: 'p', line: 'sleep 1000' });

  let now = await running();
  while (now.chats.length < 2 || now.chats.some(({ isBusy }) => !isBusy) || now.shells[0]?.program !== 'sleep') now = await running();
  assert.deepEqual(now.chats.map(({ id }) => id).sort(), [...ids].sort());
  for (const one of [...now.chats, ...now.shells, ...now.servers]) assert.ok(one.bytes! > 1e5 && Math.abs(Date.now() - one.since!) < 120_000, JSON.stringify(one));
  assert.equal(now.shells[0]!.id, shell.id);
  assert.deepEqual(now.servers.map(({ pid, projectId, chatId }) => ({ pid, projectId, chatId })), [{ pid: server.pid, projectId: 'p', chatId: null }]);

  const { secret } = note();
  await ask('/api/restart', { when: 'quiet' });
  assert.equal(RestartSchema.parse(await ask('/api/restart')).waits, true);

  await ask(`/api/running/${ids[0]}/stop`, {});
  assert.deepEqual((await running()).chats.map(({ id }) => id), [ids[1]], 'the other goes on');
  assert.equal(note().secret, secret, 'one is still at work');
  await ask(`/api/running/${ids[1]}/stop`, {});
  // The same process, as another core. Its note is away while it changes.
  await until(() => existsSync(path.join(home, 'door.json')) && note().secret !== secret);
  assert.ok(signal(core.pid!, 0));
  assert.equal((await running()).shells[0]!.id, shell.id, 'the shell has lived through it');
  const standing: Standing = await fetch(`${note().address}/api/state`, { headers: { authorization: `Bearer ${note().secret}` } }).then((answer) => answer.json());
  assert.deepEqual([standing.newer, standing.last.map(({ chatId }) => chatId).sort()], [null, [...ids].sort()]);
});

test('the list of releases is asked once an hour and not at all when switched off; only a newer one of ours is told; a full disk ends nothing', async (t) => {
  const store = openStore('');
  let [time, asked] = [Date.now(), 0];
  let said: object | null = { tag_name: 'v2.1.0', html_url: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.1.0' };
  const news: string[] = [];
  const headers: unknown[] = [];
  const ask = (async (where: string, how: RequestInit) => {
    asked++;
    headers.push([where, how.headers, how.body]);
    return { ok: said !== null, json: async () => said };
  }) as unknown as typeof fetch;
  const look = async (more: { ours?: string; from?: string | null } = {}) => {
    const releases = releasesOn({ store, news: (topic) => news.push(topic), now: () => time, from: 'https://api.example/repos/a/b', ours: '2.0.9', ask, ...more });
    await releases.first;
    releases.close();
    return releases.newer()?.version ?? null;
  };
  assert.equal(await look({ from: null }), null, 'a checkout asks nobody');
  assert.equal(asked, 0);
  assert.equal(await look(), '2.1.0');
  assert.deepEqual([news, headers], [['restart'], [['https://api.example/repos/a/b/releases/latest', { accept: 'application/vnd.github+json' }, undefined]]]);
  assert.equal(await look(), '2.1.0');
  assert.equal(await look({ ours: '2.1.0' }), null, 'it was brought meanwhile');
  time += 59 * 60_000;
  assert.equal(await look(), '2.1.0');
  assert.equal(asked, 1, 'once an hour');
  time += 60_000;
  said = { tag_name: 'v9.0.0', html_url: 'https://evil.example/' };
  assert.equal(await look(), '2.1.0', 'a page that is not ours is not shown');
  time += 60 * 60_000;
  said = null;
  assert.equal(await look(), '2.1.0');
  assert.equal(await look(), '2.1.0');
  assert.equal(asked, 3, 'nor is one that does not answer asked again at once');
  time += 60 * 60_000;
  await look();
  assert.equal(asked, 4, 'but an hour later');
  store.settings.set('all', tellNewer, false);
  time += 25 * 60 * 60_000;
  assert.equal(await look(), null);
  assert.equal(asked, 4);
  store.settings.set('all', tellNewer, null);
  const full = { ...store, settings: { ...store.settings, set: () => { throw new Error('database or disk is full'); } } };
  t.mock.method(console, 'error', () => {});
  const releases = releasesOn({ store: full, news() {}, now: () => time, from: 'https://api.example/repos/a/b', ours: '2.0.9', ask });
  await releases.first;
  releases.close();
  store.close();
});

test('at a press the list of releases is asked at once, two presses ask once, and it says when nobody answers', async () => {
  const store = openStore('');
  let [time, asked] = [Date.now(), 0];
  let tag: string | null = 'v2.0.9';
  const ask = (async () => {
    asked++;
    return { ok: tag !== null, json: async () => ({ tag_name: tag, html_url: 'https://github.com/emberlinelabs/cindertrack/releases/tag/its' }) };
  }) as unknown as typeof fetch;
  const news: string[] = [];
  const on = (from: string | null) => releasesOn({ store, news: (topic) => news.push(topic), now: () => time, from, ours: '2.0.9', ask });
  const releases = on('https://api.example/repos/a/b');
  const press = async (one = releases) => one.routes.find(({ method, path }) => method === 'POST' && path === '/api/releases')!.run({} as never, null as never);
  await releases.first;
  const first = time;
  assert.deepEqual([releases.newer(), releases.checked()], [null, { at: first }]);

  tag = 'v2.1.0';
  time += 60_000;
  await Promise.all([press(), press()]);
  assert.equal(asked, 2);
  assert.deepEqual([releases.newer()?.version, releases.checked()], ['2.1.0', { at: time }]);
  assert.deepEqual(news, ['restart', 'restart'], 'pages hear of each answer, also of one with nothing new');

  const last = time;
  tag = null;
  time += 60_000;
  await assert.rejects(press(), { status: 502 });
  assert.deepEqual([releases.newer()?.version, releases.checked()], ['2.1.0', { at: last }], 'what was known stays');

  store.settings.set('all', tellNewer, false);
  assert.equal(releases.checked(), null);
  await assert.rejects(press(), { status: 409 });
  store.settings.set('all', tellNewer, null);
  const checkout = on(null);
  assert.equal(checkout.checked(), null);
  await assert.rejects(press(checkout), { status: 409 });
  assert.equal(asked, 3);
  for (const one of [releases, checkout]) one.close();
  store.close();
});

test('it asks by itself hour after hour, soon after a sleep and with a clock that was set back; what comes after the end is not kept', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const store = openStore('');
  let [time, asked] = [Date.now(), 0];
  // As a version before this one kept it.
  store.settings.set('all', 'newest-release', { at: time, version: '2.0.9', page: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v2.0.9' });
  let answer: (tag: string) => void = () => {};
  const ask = (() => {
    asked++;
    return new Promise((done) => (answer = (tag) => done({ ok: true, json: async () => ({ tag_name: tag, html_url: `https://github.com/emberlinelabs/cindertrack/releases/tag/${tag}` }) })));
  }) as unknown as typeof fetch;
  const news: string[] = [];
  const releases = releasesOn({ store, news: (topic) => news.push(topic), now: () => time, from: 'https://api.example/repos/a/b', ours: '2.0.9', ask });
  const press = async () => releases.routes[0]!.run({} as never, null as never);
  const passes = (clock: number) => {
    time += clock;
    t.mock.timers.tick(5 * 60_000);
  };
  await releases.first;
  assert.deepEqual([asked, releases.checked()], [0, { at: null }]);

  passes(8 * 60 * 60_000);
  assert.equal(asked, 1, 'the computer slept');
  const pressed = press();
  answer('v2.0.9');
  await pressed;
  assert.deepEqual([asked, releases.checked()], [1, { at: time }], 'a press takes the answer that is on its way');
  passes(5 * 60_000);
  assert.equal(asked, 1);
  passes(-3 * 60 * 60_000);
  assert.equal(asked, 2, 'nobody waits until the clock is there again');

  const late = press();
  releases.close();
  answer('v2.1.0');
  await assert.rejects(late, { status: 502 });
  passes(8 * 60 * 60_000);
  assert.deepEqual([asked, news, releases.newer()], [2, ['restart'], null]);
  store.close();
});

test('the end of the log is kept, in whole lines', () => {
  const written: string[] = [];
  const stream = { write: (text: string) => written.push(text) > 0 };
  const end = endOf(stream as unknown as NodeJS.WriteStream);
  assert.equal(end(), '');
  stream.write('One\n');
  assert.equal(end(), 'One\n');
  for (let at = 0; at < 3000; at++) stream.write(`line ${at}\n`);
  assert.match(end(), /^line \d+\n[^]*line 2999\n$/);
  assert.ok(end().length <= 20_000);
  assert.equal(written.length, 3001);
});
