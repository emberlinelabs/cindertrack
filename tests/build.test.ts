import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

import { signal } from '../adapters/processes.ts';
import { endRunners } from '../core/chats/tests/world.ts';
import { openStore } from '../core/store/open.ts';
import { Reader, until } from '../core/tests/house.ts';
import { newId } from '../protocol/ids.ts';
import { noteIn } from '../shells/socket.ts';

const root = path.join(import.meta.dirname, '..');
// A copy, so that nothing is built or taken away where somebody works.
const copy = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cindertrack-build-')));
after(() => fs.rmSync(copy, { recursive: true, force: true }));
for (const part of ['protocol', 'adapters', 'runner', 'shells', 'core', 'skills', 'built.mjs', 'newest.mjs', 'build.mjs', 'start.mjs', 'cindertrack.mjs', 'licences.mjs', 'only-ours.mjs', 'package.json', 'package-lock.json'])
  fs.cpSync(path.join(root, part), path.join(copy, part), { recursive: true });
fs.symlinkSync(path.join(root, 'node_modules'), path.join(copy, 'node_modules'), 'junction');

const run = async (file: string, ...words: string[]) => (await promisify(execFile)(process.execPath, [path.join(copy, file), ...words]).catch((failed) => failed)).stdout as string;
const builds = () => fs.readdirSync(path.join(copy, 'dist'));
const commandOf = (pid: number) => execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });

async function startCore(home: string) {
  const env = { ...process.env, HOME: copy, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', PI_CODING_AGENT_DIR: '', PI_CODING_AGENT_SESSION_DIR: '', CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1' };
  const core = spawn(process.execPath, [path.join(copy, 'start.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const [said] = await once(core.stdout, 'data');
  return { core, command: commandOf(core.pid!), address: String(said).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] };
}

/** What a page does: it signs in, begins a chat and waits for the answer. */
async function talk(home: string, address: string): Promise<void> {
  const post = async (to: string, body: object, key?: string) =>
    (await fetch(address + to, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(body) })).json();
  const { code } = await post('/api/codes', {}, JSON.parse(fs.readFileSync(path.join(home, 'door.json'), 'utf8')).secret);
  const { token } = await post('/api/pair', { code, name: 'Phone' });
  const chatId = newId();
  const reader = new Reader(Number(new URL(address).port), token, chatId, null);
  await until(() => reader.of('lists').length > 0);
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  reader.send({ type: 'do', id: 'd', action: { type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: { id: 'm', text: 'Hello', files: [] }, ownFolder: false } });
  reader.send({ type: 'watch', chatId, after: null });
  await until(() => [...reader.rows.values()].filter((row) => row.kind === 'words').length === 2);
}

test('what is built from these sources is used, and stays for as long as it runs', { skip: process.platform === 'win32' }, async (t) => {
  const home = path.join(copy, 'home');
  fs.mkdirSync(home);
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'P', path: copy, missing: false });
  store.close();
  t.after(() => endRunners(home));
  const before = await startCore(home);
  t.after(() => before.core.kill('SIGKILL'));
  assert.ok(before.command.includes(path.join(copy, 'core/main.ts')), 'without a build it is the TypeScript');
  before.core.kill();
  await once(before.core, 'exit');

  await run('build.mjs');
  const [first] = builds();
  for (const part of ['core', 'protocol']) {
    const texts = (folder: string) => fs.readdirSync(path.join(copy, folder, 'words')).filter((name) => name.endsWith('.json'));
    assert.deepEqual(fs.readdirSync(path.join(copy, 'dist', first!, 'words', part)), texts(part), `the words of ${part}/ go along`);
  }
  const { core, command, address } = await startCore(home);
  t.after(() => core.kill('SIGKILL'));
  assert.ok(command.includes(path.join(copy, 'dist', first!, 'core-main.js')), command);
  await talk(home, address!);
  const [folder] = fs.readdirSync(path.join(home, 'run'));
  const { pid } = JSON.parse(fs.readFileSync(path.join(home, 'run', folder!, 'state.json'), 'utf8'));
  assert.ok(commandOf(pid).includes(path.join(copy, 'dist', first!, 'runner-main.js')), 'its runners are of the same build');
  const said = (env: object, word: string) => promisify(execFile)(process.execPath, [path.join(copy, 'cindertrack.mjs'), word], { env: { ...process.env, CINDERTRACK_HOME: home, ...env } }).catch((failed) => failed);
  assert.match((await said({}, 'status')).stdout, new RegExp(`process ${core.pid}`));
  assert.match((await said({ CINDERTRACK_TOOLS: 'http://127.0.0.1:9' }, 'goal')).stdout, /only within a chat/, 'an agent has a command of its own');

  fs.appendFileSync(path.join(copy, 'protocol/ids.ts'), '\n');
  const { programAt } = await import(path.join(copy, 'built.mjs'));
  assert.equal(programAt('core/main'), path.join(copy, 'core/main.ts'), 'a source has changed since');
  await run('build.mjs');
  assert.equal(builds().length, 2, 'the core still runs the first one');
  core.kill();
  await once(core, 'exit');
  await run('build.mjs');
  assert.equal(builds().length, 2, 'the runner still does');
  endRunners(home);
  await until(() => !signal(pid, 0));
  await run('build.mjs');
  assert.deepEqual(builds().includes(first!), false);
  assert.equal(builds().length, 1);
});

test('CinderTrack and Node are replaced beneath a core: Node is found again, a new CinderTrack is asked for and started, and the agents go on', { skip: process.platform === 'win32' }, async (t) => {
  await run('build.mjs');
  // As a package manager has it: a folder for each version of Node, and a package with one build.
  const place = fs.realpathSync(fs.mkdtempSync('/tmp/ct-up-'));
  const [app, home, node] = [path.join(place, 'app'), path.join(place, 'h'), path.join(place, 'node/24/bin/node')] as const;
  fs.mkdirSync(app);
  for (const part of ['cindertrack.mjs', 'start.mjs', 'built.mjs', 'newest.mjs', 'package.json', 'skills', 'dist']) fs.cpSync(path.join(copy, part), path.join(app, part), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'));
  fs.mkdirSync(path.dirname(node), { recursive: true });
  fs.copyFileSync(fs.realpathSync(process.execPath), node);
  fs.chmodSync(node, 0o755);
  const bin = path.join(place, 'bin');
  fs.mkdirSync(bin);
  fs.symlinkSync(node, path.join(bin, 'node'));

  const env = { PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh', USER: process.env.USER, HOME: place, CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1' };
  const core = spawn(node, [path.join(app, 'cindertrack.mjs'), 'start'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => {
    core.kill('SIGKILL');
    endRunners(home);
    try {
      signal(JSON.parse(fs.readFileSync(noteIn(path.join(home, 'shells')), 'utf8')).pid, 'SIGTERM');
    } catch {
      // It had none.
    }
    fs.rmSync(place, { recursive: true, force: true, maxRetries: 5 });
  });
  await once(core.stdout, 'data');
  const doorNow = () => JSON.parse(fs.readFileSync(path.join(home, 'door.json'), 'utf8')) as { address: string; secret: string };
  const { address, secret } = doorNow();
  const ask = async (to: string, key: string, body?: object) => {
    const answer = await fetch(address + to, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() as any };
  };
  const { body: { token } } = await ask('/api/pair', '', { code: (await ask('/api/codes', secret, {})).body.code, name: 'Phone' });
  const { body: { project } } = await ask('/api/projects', token, { kind: 'new', parent: '~', name: 'p' });
  const pageOf = async (chatId: string) => {
    const page = new Reader(Number(new URL(address).port), token, chatId, null);
    await until(() => page.of('lists').length > 0);
    page.send({ type: 'watch', chatId, after: null });
    return page;
  };
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  const begin = async (text: string) => {
    const chatId = newId();
    const page = await pageOf(chatId);
    page.send({ type: 'do', id: newId(), action: { type: 'chat-begin', chatId, projectId: project.id, adapter: 'scripted', options, message: { id: newId(), text, files: [] }, ownFolder: false } });
    page.send({ type: 'watch', chatId, after: null });
    return { chatId, page };
  };
  const wordsOf = (page: Reader) => [...page.rows.values()].filter((row) => row.kind === 'words').length;
  const first = await begin('one');
  await until(() => wordsOf(first.page) === 2);
  const runners = () => fs.readdirSync(path.join(home, 'run')).map((name) => JSON.parse(fs.readFileSync(path.join(home, 'run', name, 'state.json'), 'utf8')).pid as number);
  const [runner] = runners();

  // Node: the folder of the old version goes, and the link leads to the new one.
  fs.renameSync(path.join(place, 'node/24'), path.join(place, 'node/25'));
  fs.rmSync(path.join(bin, 'node'));
  fs.symlinkSync(path.join(place, 'node/25/bin/node'), path.join(bin, 'node'));
  const second = await begin('two');
  await until(() => wordsOf(second.page) === 2);
  assert.partialDeepStrictEqual((await ask('/api/restart', token)).body, { needed: false, can: true });

  // CinderTrack: another build stands where the old one stood.
  const [build] = fs.readdirSync(path.join(app, 'dist'));
  const [old, fresh] = [build!, '0123456789abcdef'].map((name) => path.join(app, 'dist', name)) as [string, string];
  fs.renameSync(old, fresh);
  const third = await begin('three');
  await until(() => [...third.page.rows.values()].some((row) => JSON.stringify(row.body).includes('CinderTrack was updated and has to start again')));
  assert.equal((await ask('/api/shells', token, { projectId: project.id })).body.error?.code, 'updated');
  await until(() => third.page.of('changed').some(({ topics }) => topics.includes('restart')));
  assert.partialDeepStrictEqual((await ask('/api/restart', token)).body, { needed: true, can: true });
  // While it is not whole the old one goes on.
  fs.renameSync(path.join(fresh, 'core-command.js'), path.join(fresh, 'later.js'));
  assert.equal((await ask('/api/restart', token, {})).body.error?.code, 'not-ready');
  fs.renameSync(path.join(fresh, 'later.js'), path.join(fresh, 'core-command.js'));

  assert.equal((await ask('/api/restart', token, {})).status, 200);
  await until(() => {
    try {
      return doorNow().secret !== secret;
    } catch {
      // The old one has taken its note away.
      return false;
    }
  });
  assert.equal(doorNow().address, address, 'open pages find it again');
  assert.match(commandOf(core.pid!), /0123456789abcdef\/core-main\.js/, 'in the same process, so in the same window');
  assert.ok(signal(runner!, 0) && core.exitCode === null);
  assert.partialDeepStrictEqual((await ask('/api/restart', token)).body, { needed: false, can: true });
  const again = await pageOf(third.chatId);
  again.send({ type: 'do', id: newId(), action: { type: 'queue-go-on', chatId: third.chatId } });
  await until(() => wordsOf(again) === 2);
  const same = await pageOf(first.chatId);
  same.send({ type: 'do', id: newId(), action: { type: 'send', chatId: first.chatId, message: { id: newId(), text: 'more', files: [] } } });
  await until(() => wordsOf(same) === 4);
  assert.ok(signal(runner!, 0), 'its agent is the one from before');
  assert.equal((await ask('/api/shells', token, { projectId: project.id })).status, 200);
});
