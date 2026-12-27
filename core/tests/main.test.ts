import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { newId } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import { endRunners } from '../chats/tests/world.ts';
import { readStartOptions } from '../start-options.ts';
import { openStore } from '../store/open.ts';
import { Reader, until } from './house.ts';

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-')));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

function startCore(env: Record<string, string>) {
  const core = spawn(process.execPath, [path.join(import.meta.dirname, '../main.ts')], {
    // The core looks for the chats of the agents: not for those of whoever runs the tests.
    env: { ...process.env, HOME: folder, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', PI_CODING_AGENT_DIR: '', PI_CODING_AGENT_SESSION_DIR: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let said = '';
  core.stdout.on('data', (data) => (said += data));
  core.stderr.on('data', (data) => (said += data));
  return { core, said: () => said };
}

test('without settings it is port 3010 and ~/.cindertrack', () => {
  assert.deepEqual(readStartOptions({}), { port: 3010, home: path.join(homedir(), '.cindertrack'), addresses: [], sshConfig: null, pack: null });
});

test('more addresses are taken only as a browser would name them', () => {
  const read = (addresses: string) => readStartOptions({ CINDERTRACK_ADDRESSES: addresses }).addresses;
  assert.deepEqual(read('https://a.example, http://b.example:8080'), ['https://a.example', 'http://b.example:8080']);
  for (const wrong of ['a.example', 'https://a.example/', 'https://A.example', 'https://a.example:443', 'ftp://a.example', '*'])
    assert.throws(() => read(wrong), /CINDERTRACK_ADDRESSES/, wrong);
});

test('it refuses port 3002 and what is no port', () => {
  for (const port of ['3002', ' 3002', '03002', '65536', '-1', '1.5', 'web'])
    assert.throws(() => readStartOptions({ CINDERTRACK_PORT: port, CINDERTRACK_HOME: folder }), /CINDERTRACK_PORT/, port);
});

test('it refuses the data folder of the older app, by name and through a link', () => {
  const older = path.join(folder, '.emberline');
  mkdirSync(older);
  symlinkSync(older, path.join(folder, 'link'));
  for (const home of [older, `${older}/`, path.join(older, 'inside'), path.join(folder, '.Emberline'), path.join(folder, 'link'), path.join(folder, 'link/new')])
    assert.throws(() => readStartOptions({ CINDERTRACK_HOME: home }), /CINDERTRACK_HOME/, home);
});

const portOf = (address: string) => Number(new URL(address).port);
async function post(address: string, body: unknown, token?: string) {
  const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) };
  const response = await fetch(address, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

async function started(home: string, env: Record<string, string> = {}) {
  const { core, said } = startCore({ CINDERTRACK_PORT: '0', CINDERTRACK_HOME: home, ...env });
  while (!said().includes('\n') && core.exitCode === null) await Promise.race([once(core.stdout, 'data'), once(core, 'exit')]);
  const address = said().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(address, said());
  return { core, said, address };
}

test('GET /health answers, on 127.0.0.1 and with a data folder only the owner can open', async () => {
  const home = path.join(folder, 'home');
  const { core, address } = await started(home);
  try {
    const health = await fetch(`${address}/health`);
    assert.equal(health.headers.get('keep-alive'), 'timeout=75');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, name: 'cindertrack' });
    assert.equal((await fetch(`${address}/health`, { method: 'POST' })).status, 404);
    assert.doesNotMatch(await (await fetch(`${address}/..%2fpackage.json`)).text(), /"version"/);
    assert.equal(statSync(home).mode & 0o777, 0o700);
    for (const file of readdirSync(home, { withFileTypes: true })) if (file.isFile()) assert.equal(statSync(path.join(home, file.name)).mode & 0o777, 0o600, file.name);
  } finally {
    core.kill();
  }
});

test('`pair` gives a way in to who can read the data folder; the code is in no log, and the note goes with the core', async () => {
  const home = path.join(folder, 'paired');
  const { core, said, address } = await started(home);
  const pair = () => promisify(execFile)(process.execPath, [path.join(import.meta.dirname, '../pair.ts')], { env: { ...process.env, CINDERTRACK_HOME: home } });
  try {
    const { stdout } = await pair();
    const code = stdout.match(new RegExp(`${address}/#in=(\\S+)`))![1];
    const paired = await fetch(`${address}/api/pair`, { method: 'POST', body: JSON.stringify({ code }) });
    assert.equal(paired.status, 200);
    assert.ok(!said().includes('#in='));
  } finally {
    core.kill();
  }
  assert.deepEqual(await once(core, 'close'), [0, null]);
  assert.equal(existsSync(path.join(home, 'door.json')), false);
  await assert.rejects(pair(), /No CinderTrack runs/);
});

test('a chat over the live line; its runner has the tools, and the core stops and starts without it', async (t) => {
  const home = path.join(folder, 'whole');
  mkdirSync(home);
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  store.close();
  t.after(() => endRunners(home));

  const env = { CINDERTRACK_TEST_ADAPTERS: '1' };
  const first = await started(home, env);
  const { secret } = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));
  const { body: made } = await post(`${first.address}/api/codes`, {}, secret);
  const { body: paired } = await post(`${first.address}/api/pair`, { code: made.code, name: 'Phone' });
  const chatId = newId();
  const act = (reader: Reader, id: string, action: Action) => {
    reader.send({ type: 'do', id, action });
    return until(() => reader.of('did').some((frame) => frame.id === id)).then(() => assert.equal(reader.of('did').find((frame) => frame.id === id)!.error, undefined));
  };
  const words = (reader: Reader) => [...reader.rows.values()].flatMap((row) => (row.kind === 'words' ? row.body.text : []));
  const options = { model: 'big', effort: 'low', permission: 'ask', fast: false } as const;

  const reader = new Reader(portOf(first.address), paired.token, chatId, null);
  await until(() => reader.of('lists').length > 0);
  await act(reader, 'd1', { type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: { id: 'm1', text: 'Hello there', files: [] }, ownFolder: false });
  reader.send({ type: 'watch', chatId, after: null });
  await until(() => words(reader).length === 2);
  assert.deepEqual(words(reader), ['Hello there', 'Hello there']);

  const known = await (await fetch(`${first.address}/api/agents?project=p`, { headers: { authorization: `Bearer ${paired.token}` } })).json();
  assert.deepEqual([known.first, known.agents.find(({ id }: { id: string }) => id === 'scripted').last], ['scripted', { model: 'big', effort: 'low' }], 'the next chat here begins as this one did');
  await act(reader, 'd1b', { type: 'change', chatId, options: { effort: 'high' } });

  const [run] = readdirSync(path.join(home, 'run'));
  const { tools, offers } = JSON.parse(readFileSync(path.join(home, 'run', run!, 'start.json'), 'utf8')).input;
  assert.deepEqual([tools, offers[0].name], [null, 'helper_start'], 'the runner gets the tools to offer, and no right to the core');

  first.core.kill();
  assert.deepEqual(await once(first.core, 'close'), [0, null]);
  const second = await started(home, env);
  const again = new Reader(portOf(second.address), paired.token, chatId, reader.cursor);
  await until(() => again.of('lists').length > 0);
  await act(again, 'd2', { type: 'send', chatId, message: { id: 'm2', text: 'two', files: [] } });
  await until(() => words(again).length === 2);
  assert.deepEqual([words(again), readdirSync(path.join(home, 'run'))], [['two', 'two'], [run]]);
  second.core.kill();
  await once(second.core, 'close');
});

test('a taken port: it names the process that has it, leaves with code 1 and makes no folder', async () => {
  const other = createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address() as AddressInfo;
  const home = path.join(folder, 'unused');
  const { core, said } = startCore({ CINDERTRACK_PORT: String(port), CINDERTRACK_HOME: home });
  const [code] = await once(core, 'close');
  other.close();
  assert.equal(code, 1);
  assert.match(said(), new RegExp(`Port ${port} is taken by .*${process.pid}`));
  assert.equal(existsSync(home), false);
});

test('two cores with one data folder: the second leaves with code 1 and names the first, on its port or on another', async () => {
  const home = path.join(folder, 'both');
  const { core, address } = await started(home);
  try {
    for (const port of [new URL(address).port, '0']) {
      const second = startCore({ CINDERTRACK_PORT: port, CINDERTRACK_HOME: home });
      assert.deepEqual(await once(second.core, 'close'), [1, null]);
      assert.match(second.said(), new RegExp(`already works with the data in ${home}: process ${core.pid}, at ${address}`));
      assert.doesNotMatch(second.said(), /CINDERTRACK_PORT/);
    }
  } finally {
    core.kill('SIGKILL');
  }
  await once(core, 'close');
  const third = await started(home);
  third.core.kill();
  await once(third.core, 'close');
});

test('an error that nobody caught is written down, and the core ends in good order with 1; who ends it gets 0, also when that goes wrong', async () => {
  const [thrown, rejected] = ["throw new Error('left alone')", "void Promise.reject(new Error('left alone'))"];
  // The last: once told to end, one more goes wrong while it closes. Of two signals nobody knows which is heard first.
  for (const [n, signals, work, code] of [[1, ['SIGUSR2'], thrown, 1], [2, ['SIGUSR2'], rejected, 1], [3, ['SIGTERM'], thrown, 0], [4, ['SIGTERM'], thrown, 0]] as const) {
    const home = path.join(folder, `fails${n}`);
    const { core, said } = await started(home, { NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(n === 4 ? `process.on('SIGTERM',()=>setImmediate(()=>{${work}}))` : `process.on('SIGUSR2',()=>{${work}})`)}` });
    const ended = once(core, 'exit');
    for (const signal of signals) core.kill(signal);
    assert.deepEqual(await ended, [code, null], said());
    assert.equal(/nobody caught[^]*left alone[^]*at /.test(said()), code === 1 || said().includes('left alone'), said());
    assert.equal(existsSync(path.join(home, 'door.json')), false, 'its note is gone');
    const again = await started(home);
    again.core.kill();
    await once(again.core, 'exit');
  }
});

test('begun at login beside one that runs, it leaves without a failure, or the system would begin it for ever', async () => {
  const home = path.join(folder, 'twice');
  const first = await started(home);
  const second = startCore({ CINDERTRACK_PORT: '0', CINDERTRACK_HOME: home, CINDERTRACK_AT_LOGIN: '1' });
  assert.deepEqual(await once(second.core, 'exit'), [0, null]);
  assert.match(second.said(), /already works with the data/);
  first.core.kill();
  await once(first.core, 'exit');
});

test('begun at login the agents have what the shell of the person sets, and its own settings stay', { skip: process.platform === 'win32' }, async () => {
  const person = path.join(folder, 'person');
  mkdirSync(person);
  for (const name of ['.zshrc', '.bash_profile', '.profile']) writeFileSync(path.join(person, name), 'export A_KEY=from-the-shell CINDERTRACK_ADDRESSES=nonsense\n');
  const tells = `--import data:text/javascript,${encodeURIComponent("process.on('SIGUSR2',()=>console.log('A_KEY is '+process.env.A_KEY))")}`;
  for (const [n, atLogin, has] of [[1, '1', 'from-the-shell'], [2, '', 'undefined']] as const) {
    const { core, said } = await started(path.join(folder, `shell${n}`), { HOME: person, ZDOTDIR: person, TERM: '', NODE_OPTIONS: tells, CINDERTRACK_AT_LOGIN: atLogin, CINDERTRACK_ADDRESSES: 'https://a.example' });
    core.kill('SIGUSR2');
    await until(() => said().includes('A_KEY is '));
    assert.ok(said().includes(`A_KEY is ${has}\n`), said());
    core.kill();
    await once(core, 'exit');
  }
});
