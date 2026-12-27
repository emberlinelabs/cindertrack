import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { signal } from '../../adapters/processes.ts';
import { AwakeSchema } from '../../protocol/more-settings.ts';
import type { Topic } from '../../protocol/wire.ts';
import { newId } from '../../protocol/ids.ts';
import { commandFor, createHold } from '../../runner/awake.ts';
import { endRunners } from '../chats/tests/world.ts';
import { awakeOn, keepAwake } from '../awake.ts';
import { openStore } from '../store/open.ts';
import { Reader, until } from './house.ts';

/** Stands in for the program of the system: notes for whom it was started and which it is, and lives as long as that process. No test keeps this computer awake. */
function standIn(t: TestContext) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-awake-')));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const program = path.join(folder, 'stay-awake');
  writeFileSync(program, `#!/bin/sh\necho "$1 $$" >> "${folder}/started"\nwhile kill -0 "$1" 2>/dev/null; do sleep 0.05; done\n`, { mode: 0o755 });
  const started = () => (existsSync(path.join(folder, 'started')) ? readFileSync(path.join(folder, 'started'), 'utf8').trim().split('\n').map((line) => line.split(' ').map(Number) as [number, number]) : []);
  return { folder, program, started, living: () => started().filter(([, pid]) => signal(pid, 0)).map(([of]) => of) };
}

test('it is held while it is needed, does not flicker between two turns, and is let go at the end', async (t) => {
  const { program, started, living } = standIn(t);
  const hold = createHold({ command: [program, String(process.pid)], graceMs: 300 });
  t.after(() => hold.end());
  assert.equal(hold.state, 'free');
  hold.need(true);
  await until(() => living().length === 1);
  assert.equal(hold.state, 'held');
  hold.need(false);
  hold.need(true);
  hold.need(false);
  await until(() => hold.state === 'free' && living().length === 0);
  assert.equal(started().length, 1, 'the same one all the time');
  hold.need(true);
  await until(() => living().length === 1);
  hold.end();
  await until(() => living().length === 0);
});

test('where nothing works it says so, and is not started again and again', async (t) => {
  const none = createHold({ command: null });
  none.need(true);
  assert.equal(none.state, 'cannot');
  const missing = createHold({ command: ['/no/such/program'] });
  t.after(() => missing.end());
  missing.need(true);
  await until(() => missing.state === 'cannot');
  let changes = 0;
  const quits = createHold({ command: ['/usr/bin/true'], changed: () => changes++ });
  t.after(() => quits.end());
  quits.need(true);
  await until(() => quits.state === 'cannot');
  const then = changes;
  for (let n = 0; n < 50; n++) quits.need(true);
  assert.deepEqual([quits.state, changes], ['cannot', then]);
});

test('what other people on this computer have at work holds it too, unless its owner said never', async (t) => {
  const { program, living } = standIn(t);
  const store = openStore('');
  let theirs = 1;
  const listeners = new Set<(topics: Topic[]) => void>();
  const news = (...topics: Topic[]) => { for (const listener of listeners) listener(topics); };
  const awake = awakeOn({ store, news, onNews: (listener) => (listeners.add(listener), () => listeners.delete(listener)), environment: { CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_AWAKE_STAND_IN: program }, graceMs: 50, others: () => theirs });
  t.after(() => (awake.close(), store.close()));
  await until(() => living().length === 1);
  store.settings.set('all', keepAwake, 'never');
  news('settings');
  await until(() => living().length === 0);
  store.settings.set('all', keepAwake, 'working');
  news('settings');
  await until(() => living().length === 1);
  theirs = 0;
  news('settings');
  await until(() => living().length === 0);
});

test('each system has its own program; the tests of the app never get one', () => {
  assert.deepEqual(commandFor('darwin', 7, {}), ['/usr/bin/caffeinate', '-i', '-w', '7']);
  assert.deepEqual([commandFor('linux', 7, {})![0], commandFor('win32', 7, {})![0], commandFor('freebsd', 7, {})], ['systemd-inhibit', 'powershell.exe', null]);
  assert.equal(commandFor('darwin', 7, { CINDERTRACK_TEST_ADAPTERS: '1' }), null);
});

test('a turn holds the computer awake and an open chat does not; killed, the core leaves nothing behind, and the runner does it until its turn is over', async (t) => {
  const { folder, program, living } = standIn(t);
  const home = path.join(folder, 'data');
  mkdirSync(home);
  const go = path.join(folder, 'go');
  const script = path.join(folder, 'script.json');
  writeFileSync(script, JSON.stringify({ long: [{ type: 'turn-began', turnId: 'long' }, { step: 'person' }, { step: 'go', file: go }, { type: 'turn-over', turnId: 'long', how: 'done' }] }));
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  store.close();
  const env = { ...process.env, HOME: folder, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CINDERTRACK_PORT: '0', CINDERTRACK_HOME: home, CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: script, CINDERTRACK_AWAKE_STAND_IN: program };
  const core = spawn(process.execPath, [path.join(import.meta.dirname, '../main.ts')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => {
    core.kill('SIGKILL');
    await endRunners(home);
  });
  await once(core.stdout, 'data');
  const { address, secret } = JSON.parse(readFileSync(path.join(home, 'door.json'), 'utf8'));
  let token = secret;
  const ask = async (where: string, body?: unknown) => (await fetch(`${address}${where}`, { headers: { authorization: `Bearer ${token}` }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) })).json();
  token = (await ask('/api/pair', { code: (await ask('/api/codes', {})).code })).token;
  const awake = async () => AwakeSchema.parse(await ask('/api/awake'));
  assert.deepEqual(await awake(), { setting: 'working', state: 'free', by: { chats: [], rings: 0, runs: [], people: 0 } });

  const chatId = newId();
  const reader = new Reader(Number(new URL(address).port), token, chatId, null);
  await until(() => reader.of('lists').length > 0);
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  reader.send({ type: 'do', id: 'd', action: { type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: { id: 'm', text: 'long', files: [] }, ownFolder: false } });
  await until(() => living().includes(core.pid!));
  const held = await awake();
  assert.deepEqual([held.state, held.by.chats.map(({ id }) => id)], ['held', [chatId]]);
  assert.deepEqual(living(), [core.pid], 'the runner leaves it to the core');

  await ask('/api/settings', { set: { keepAwake: 'never' } });
  await until(() => living().length === 0);
  await ask('/api/settings', { set: { keepAwake: 'working' } });
  await until(() => living().length === 1);

  core.kill('SIGKILL');
  await until(() => living().length === 1 && living()[0] !== core.pid);
  writeFileSync(go, '');
  await until(() => living().length === 0);
});
