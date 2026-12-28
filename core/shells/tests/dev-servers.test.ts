import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import type { DevServers } from '../../../protocol/shells.ts';
import { folderOf } from '../../live/from-store.ts';
import { Refusal } from '../../refusal.ts';
import { openStore } from '../../store/open.ts';
import { devServersOn, launchesIn, serversBroughtBy } from '../dev-servers.ts';
import { agentShellsOn } from '../for-agents.ts';
import { leaveOn } from '../leave.ts';
import { createShells } from '../shells.ts';
import { endShells, newHome } from './help.ts';

const home = newHome();
const work = path.join(home, 'work');
const store = openStore('');
store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
store.chats.add({ id: 'a', projectId: 'p', title: 'a', adapter: 'claude', folder: work, createdAt: 1, options: { model: null, effort: null, permission: 'free', fast: false } });
const shells = createShells({ home, folderOf: folderOf(store) });

let agreed: string[] = [];
const ports = { store, agreed: () => agreed, folderOf: (projectId: string, chatId: string | null) => folderOf(store)(projectId, chatId === null ? {} : { chatId }) };
const servers = devServersOn({ ...ports, mayRun: true });
servers.use(shells);
const ours = agentShellsOn({ showTo: async () => '', store, leave: leaveOn({ store, now: Date.now, kept: () => [], ruleOn: () => null }), commandsFor: async () => ({ commands: [], wrong: [] }), servers, environmentOf: () => ({}), mayReadAll: () => false });
ours.use(shells);
const chat = () => store.chats.get('a')!;
const never = new AbortController().signal;

const write = (configurations: unknown, more = {}) => {
  mkdirSync(path.join(work, '.claude'), { recursive: true });
  writeFileSync(path.join(work, '.claude/launch.json'), `// ours\n${JSON.stringify({ version: '0.0.1', ...more, configurations })}`);
};
const agree = () => (agreed = serversBroughtBy(work).map(({ id }) => id));
const post = async (name: string, go: 'start' | 'stop', from = servers) =>
  (await from.routes[1]!.run({ params: { id: 'p' }, query: new URLSearchParams(), body: { name, go } } as never, {} as never) as { body: DevServers }).body;
const now = async (name: string) => (await servers.list('p', work)).servers.find((one) => one.name === name)!;
const refusedAs = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;

async function until(holds: () => Promise<boolean>, what: string): Promise<void> {
  for (const giveUp = performance.now() + 20_000; !(await holds()); await pause(50)) assert.ok(performance.now() < giveUp, `This never came: ${what}`);
}

/** A port nobody has, and one somebody listens on. */
async function taken(): Promise<{ port: number; free(): Promise<void> }> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { port: (server.address() as { port: number }).port, free: () => new Promise((done) => server.close(() => done())) };
}
async function freePort(): Promise<number> {
  const { port, free } = await taken();
  await free();
  return port;
}

writeFileSync(path.join(work, 'server.cjs'), "require('node:http').createServer((_, answer) => answer.end('hello')).listen(process.env.PORT, '127.0.0.1', () => console.log('listens at ' + process.env.PORT, process.argv.slice(2).join(' ')));\n");

afterEach(async () => {
  for (const { id } of await shells.list()) await shells.close(id, true);
  agreed = [];
});
after(() => {
  shells.leave();
  endShells(home);
  store.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('the file is read as Claude Code publishes it; what cannot be used is named and leaves the others alone', () => {
  write([
    { name: 'web', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev', '--', '--port', '3000'], cwd: '${workspaceFolder}/apps/my web', env: { NODE_ENV: "it's" } },
    { name: 'api', program: 'server.js', args: ['--verbose'], port: 4000 },
    { name: 'out', program: 'x.js', cwd: '../..' },
    { name: 'web', program: 'again.js' },
    { name: 'none' },
    { name: 'hidden', program: 'x\u202e.js' },
  ], { autoVerify: false });
  const { wrong, looks } = launchesIn(work);
  assert.deepEqual([wrong, looks], [['out', 'web', '5', '6'], false]);
  assert.deepEqual(serversBroughtBy(work).map(({ runs }) => runs), [
    "cd 'apps/my web' && NODE_ENV='it'\\''s' PORT=3000 npm run dev -- --port 3000",
    'PORT=4000 node server.js --verbose',
  ]);
  writeFileSync(path.join(work, '.claude/launch.json'), '{ no');
  assert.deepEqual(launchesIn(work), { launches: [], wrong: ['.claude/launch.json'], looks: true });
});

test('a server runs only once just this command was agreed to, and asks again when the file was changed', async () => {
  const port = await freePort();
  write([{ name: 'web', program: 'server.cjs', port }]);
  await assert.rejects(post('web', 'start'), refusedAs('not-agreed'));
  assert.deepEqual(await shells.list(), []);
  agree();
  assert.equal((await now('web')).agreed, true);
  write([{ name: 'web', program: 'server.cjs', args: ['--other'], port }]);
  await assert.rejects(post('web', 'start'), refusedAs('not-agreed'));
  await assert.rejects(post('web', 'start', devServersOn({ ...ports, mayRun: false })), refusedAs('no-terminal'));
});

test('it runs in a terminal, is not begun twice, tells its address, and ends with it', async () => {
  const port = await freePort();
  write([{ name: 'web', program: 'server.cjs', port }]);
  agree();
  await Promise.all([post('web', 'start'), post('web', 'start')]);
  await until(async () => (await now('web')).state === 'up', 'it is up');
  const [tab, ...others] = await shells.list();
  assert.deepEqual([others.length, tab!.name, tab!.byAgent, (await now('web')).shell], [0, 'web', false, tab!.id]);
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'hello');
  await post('web', 'stop');
  assert.deepEqual([(await now('web')).state, await shells.list()], ['off', []]);
  await until(() => fetch(`http://127.0.0.1:${port}`).then(() => false, () => true), 'nobody answers any more');
});

test('a port that is taken is told, or left for the next free one where the file allows it', async () => {
  const other = await taken();
  try {
    write([{ name: 'web', program: 'server.cjs', args: ['--port', String(other.port)], port: other.port }]);
    agree();
    await assert.rejects(post('web', 'start'), refusedAs('port-taken'));
    write([{ name: 'web', program: 'server.cjs', args: ['--port', String(other.port)], port: other.port, autoPort: true }]);
    agree();
    await post('web', 'start');
    await until(async () => (await now('web')).state === 'up', 'it is up');
    const its = await now('web');
    assert.ok(its.port > other.port);
    assert.match(await shells.textForAgent(its.shell!, true), new RegExp(`listens at ${its.port} --port ${its.port}`));
  } finally {
    await other.free();
  }
});

test('an agent finds it with the saved commands, begins it by its name, and ends only its own', async () => {
  const port = await freePort();
  write([{ name: 'Web', program: 'server.cjs', port }]);
  assert.match((await ours.read(chat(), {})).text, /Servers of the project[^]*"Web" \(PORT=\d+ node server\.cjs\) is not running/);
  assert.match((await ours.run(chat(), { saved: 'web' }, never)).text, /nobody has agreed to it yet/);
  agree();
  const begun = await ours.run(chat(), { saved: 'web' }, never);
  assert.match(begun.text, new RegExp(`http://localhost:${port}[^]*listens at ${port}`));
  assert.match((await ours.run(chat(), { saved: 'web' }, never)).text, new RegExp(`runs already: "Web".* is up at http://localhost:${port}`));
  assert.match((await ours.end(chat(), { terminal: (await now('Web')).shell! })).text, /was ended/);
  await post('Web', 'start');
  await until(async () => (await now('Web')).state === 'up', 'it is up');
  assert.equal((await ours.end(chat(), { terminal: (await now('Web')).shell! })).ok, false, 'the person began this one');
});

test('one that fails says so and keeps its terminal, until it is begun anew', async () => {
  write([{ name: 'web', program: 'missing.cjs', port: await freePort() }]);
  agree();
  await post('web', 'start');
  const { shell } = await now('web');
  await until(async () => (await now('web')).state === 'ended', 'it has ended');
  assert.match(await shells.textForAgent(shell!, true), /Cannot find module/);
  await post('web', 'start');
  assert.equal((await shells.list()).length, 1);
  assert.notEqual((await now('web')).shell, shell);
});
