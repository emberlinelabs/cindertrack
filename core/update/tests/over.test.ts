// The whole way of an update, with the built app as npm lays it down, an npm that only copies, and an agent at work.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

import { newId } from '../../../protocol/ids.ts';
import type { Action } from '../../../protocol/wire.ts';
import { RestartSchema, type Restart } from '../../../protocol/more-settings.ts';
import { endRunners } from '../../chats/tests/world.ts';
import { signal } from '../../../adapters/processes.ts';
import { endAllIn } from '../../living.ts';
import { openStore } from '../../store/open.ts';
import { readableFrom, steps } from '../../store/steps.ts';
import { Reader, until } from '../../tests/house.ts';
import { noteIn, stateIn } from '../notes.ts';

const isHere = { skip: process.platform === 'win32', timeout: 120_000 };
const root = path.join(import.meta.dirname, '../../..');
const place = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'ct-over-')));
after(() => fs.rmSync(place, { recursive: true, force: true, maxRetries: 5 }));

/** What a package holds, made from the sources with this change in them. */
async function pack(name: string, version: string, change: (sources: string) => void = () => {}): Promise<string> {
  const [sources, to] = [path.join(place, `${name}-sources`), path.join(place, name)];
  for (const part of ['protocol', 'adapters', 'runner', 'shells', 'core', 'skills', 'built.mjs', 'newest.mjs', 'build.mjs', 'start.mjs', 'cindertrack.mjs', 'licences.mjs', 'only-ours.mjs', 'package.json', 'package-lock.json']) fs.cpSync(path.join(root, part), path.join(sources, part), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(sources, 'node_modules'));
  edit(path.join(sources, 'package.json'), /"version": "[^"]+"/, `"version": "${version}"`);
  change(sources);
  await promisify(execFile)(process.execPath, [path.join(sources, 'build.mjs')]);
  for (const part of ['built.mjs', 'newest.mjs', 'start.mjs', 'cindertrack.mjs', 'package.json', 'skills', 'dist']) fs.cpSync(path.join(sources, part), path.join(to, part), { recursive: true });
  fs.mkdirSync(path.join(to, 'web/dist'), { recursive: true });
  fs.writeFileSync(path.join(to, 'web/dist/index.html'), '<!doctype html><script type="module" src="/assets/a.js"></script>');
  return to;
}
function edit(file: string, what: RegExp, by: string): void {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(what.test(text), `${what} is not in ${file}`);
  fs.writeFileSync(file, text.replace(what, by));
}
const inSteps = (sources: string, step: string, from = readableFrom) => {
  const file = path.join(sources, 'core/store/steps.ts');
  edit(file, /\n\];\s*$/, `\n  \`${step}\`,\n];\n`);
  edit(file, /readableFrom = \d+/, `readableFrom = ${from}`);
};
const commandOf = (pid: number) => execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
const dies = (sources: string) => fs.appendFileSync(path.join(sources, 'core/main.ts'), `\nsetInterval(() => { if (existsSync(path.join(home, 'die'))) throw new Error('It dies'); }, 50);\n`);

before(async () => {
  if (isHere.skip) return;
  await Promise.all([
    pack('old', '1.0.0'),
    pack('new', '1.1.0', (sources) => (inSteps(sources, 'ALTER TABLE chats ADD COLUMN later TEXT'), dies(sources))),
    pack('bare', '1.1.0', (sources) => (inSteps(sources, 'ALTER TABLE chats DROP COLUMN note', steps.length + 1), dies(sources))),
    pack('broken', '1.1.0', (sources) => inSteps(sources, 'ALTER TABLE nowhere ADD COLUMN later TEXT')),
  ]);
}, { timeout: 120_000 });

/** A core of 1.0.0 as npm has installed it, with one agent in the middle of a turn, and 1.1.0 to be had. */
async function world(t: TestContext, next: string, holds = 60_000) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join('/tmp', 'ct-o-')));
  const [home, work, bin, modules] = ['h', 'w', 'bin', 'npm/lib/node_modules'].map((name) => path.join(folder, name)) as [string, string, string, string];
  for (const one of [path.join(folder, 'disk'), work, bin, modules]) fs.mkdirSync(one, { recursive: true, mode: 0o700 });
  // As somebody has it whose first disk is small.
  fs.symlinkSync(path.join(folder, 'disk'), home);
  const lay = (from: string, to: string) => `mkdir -p "${to}" && cp -R "${path.join(place, from)}" "${to}/cindertrack" && for one in playwright-core node-pty; do ln -s "${path.join(root, 'node_modules')}/$one" "${to}/$one"; done`;
  await promisify(execFile)('/bin/sh', ['-c', lay('old', modules)]);
  // `npm install --prefix <folder> … cindertrack@1.1.0`
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho "$@" >> "${folder}/npm-heard"\n[ -e "${folder}/no-npm" ] && { echo 'npm error network' >&2; exit 1; }\n${lay(next, '$3/node_modules')}\n`, { mode: 0o755 });
  const releases = createServer((_, answer) => answer.end(JSON.stringify({ tag_name: 'v1.1.0', html_url: 'https://github.com/emberlinelabs/cindertrack/releases/tag/v1.1.0' }))).listen(0, '127.0.0.1');
  await once(releases, 'listening');

  const script = path.join(folder, 'script.json');
  fs.writeFileSync(script, JSON.stringify({ long: [{ type: 'turn-began', turnId: 'long' }, { step: 'person' }, { step: 'go', file: path.join(folder, 'go') }, { type: 'turn-over', turnId: 'long', how: 'done' }] }));
  const store = openStore(path.join(home, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
  store.close();
  const env = {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: folder, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_SCRIPT: script,
    CINDERTRACK_TEST_RELEASES: `http://127.0.0.1:${(releases.address() as AddressInfo).port}`, CINDERTRACK_TEST_HOLDS: String(holds),
  };
  const command = path.join(modules, 'cindertrack/cindertrack.mjs');
  const log = fs.openSync(path.join(folder, 'log'), 'a');
  const all: ReturnType<typeof spawn>[] = [];
  const start = () => {
    const one = spawn(process.execPath, [command, 'start'], { env, stdio: ['ignore', log, log] });
    all.push(one);
    return one;
  };
  const core = start();
  t.after(async () => {
    releases.close();
    for (const one of all) {
      one.kill('SIGTERM');
      if (one.exitCode === null && one.signalCode === null) await Promise.race([once(one, 'exit'), new Promise((resolve) => setTimeout(resolve, 8_000).unref())]);
      one.kill('SIGKILL');
    }
    await endAllIn(fs.realpathSync(home));
    endRunners(home);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  const said = () => fs.readFileSync(path.join(folder, 'log'), 'utf8');
  const noteFile = path.join(home, 'door.json');
  const note = () => JSON.parse(fs.readFileSync(noteFile, 'utf8')) as { address: string; secret: string };
  await until(() => fs.existsSync(noteFile), 'the first start').catch((error) => { throw new Error(`${error}\n${said()}`); });
  const { secret } = note();
  let token = secret;
  const ask = async (where: string, body?: unknown) => {
    const answer = await fetch(`${note().address}${where}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}` }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return answer.json();
  };
  token = (await ask('/api/pair', { code: (await ask('/api/codes', {})).code })).token;
  const restart = async (): Promise<Restart | null> => ask('/api/restart').then((answer) => RestartSchema.parse(answer), () => null);
  const until1 = async (holds: (now: Restart) => boolean, what: string) => {
    for (const giveUp = Date.now() + 25_000; ; await new Promise((resolve) => setTimeout(resolve, 50))) {
      const now = await restart();
      if (now && holds(now)) return now;
      if (Date.now() > giveUp) assert.fail(`${what}: ${JSON.stringify(now)}\n${said()}`);
    }
  };
  /** Each has a line of its own, as a page that was opened anew. */
  const press = async (action: Action) => {
    const reader = new Reader(Number(new URL(note().address).port), token, 'nobody', null);
    await until(() => reader.of('lists').length > 0);
    reader.send({ type: 'do', id: newId(), action });
    await until(() => reader.of('did').length > 0);
    reader.socket.close();
  };
  const begin = async (text: string) => {
    const chatId = newId();
    await press({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options: { model: null, effort: null, permission: 'ask', fast: false }, message: { id: newId(), text, files: [] }, ownFolder: false });
    return chatId;
  };
  const chats = () => {
    const db = new DatabaseSync(path.join(home, 'cindertrack.db'), { readOnly: true });
    try {
      return db.prepare(`SELECT id, state, (SELECT count(*) FROM items WHERE chat_id = chats.id AND kind = 'words' AND body ->> '$.who' = 'person') AS asked FROM chats ORDER BY created_at`).all().map((one) => ({ ...one })) as { id: string; state: string; asked: number }[];
    } finally {
      db.close();
    }
  };
  const version = async () => (await ask('/api/house').catch(() => null))?.version as string | undefined;
  const works = await begin('long');
  await until(() => chats()[0]?.state === 'working');
  await until1((now) => now.newer !== null, 'the news of 1.1.0');
  return { folder, home, core, start, ask, restart, until: until1, begin, chats, version, said, note, works, command, env, go: () => fs.writeFileSync(path.join(folder, 'go'), ''), die: () => fs.writeFileSync(path.join(home, 'die'), '') };
}

test('one press brings a new version while an agent works; it holds; the command that npm put there leads to it; and one press goes back', isHere, async (t) => {
  const w = await world(t, 'new', 500);
  const { address, secret } = w.note();
  assert.deepEqual(await w.restart().then((now) => [now!.press, now!.under, now!.failed, now!.before]), [true, null, null, null]);
  await Promise.all([w.ask('/api/update', { to: 'newer' }), w.ask('/api/update', { to: 'newer' })]);
  const now = await w.until(({ before }) => before !== null, '1.1.0');
  assert.deepEqual([now.newer, now.before, now.failed, await w.version()], [null, '1.0.0', null, '1.1.0']);
  assert.equal(fs.readFileSync(path.join(w.folder, 'npm-heard'), 'utf8').trim().split('\n').length, 1, 'two presses are one update');
  await until(() => stateIn(w.home) === 'stands');
  assert.equal(w.core.exitCode, null, 'whoever started it has the same process');
  assert.deepEqual([w.note().address, w.note().secret === secret], [address, false], 'open pages find it where it was');

  const say = async (...words: string[]) => (await promisify(execFile)(process.execPath, [w.command, ...words], { env: w.env })).stdout.trim();
  assert.equal(await say('--version'), '1.1.0');
  assert.match(await say('update'), /^Nothing newer than 1\.1\.0 is known here/);
  w.go();
  await until(() => w.chats()[0]!.state !== 'working');
  assert.deepEqual(w.chats().map(({ id, asked }) => [id, asked]), [[w.works, 1]], 'its turn was not cut');

  const since = await w.begin('since the update');
  assert.match(await say('update', '--back'), /\nCinderTrack 1\.0\.0 runs\.$/);
  const back = await w.until(({ newer, under }) => newer !== null && under === null, 'back to 1.0.0');
  assert.deepEqual([await w.version(), back.before, back.failed], ['1.0.0', null, null]);
  await until(() => stateIn(w.home) === 'stands');
  assert.deepEqual(w.chats().map(({ id }) => id), [w.works, since], 'with what was said since');
});

test('a new version that dies after a while gives way to the one before, and nothing that was done meanwhile is lost', isHere, async (t) => {
  const w = await world(t, 'new');
  await w.ask('/api/update', { to: 'newer' });
  await w.until(({ before }) => before === '1.0.0', '1.1.0');
  const meanwhile = await w.begin('while it is tried');
  w.go();
  await until(() => w.chats()[0]!.state !== 'working');
  w.die();
  const now = await w.until(({ failed }) => failed !== null, 'back to 1.0.0');
  assert.deepEqual([await w.version(), now.failed!.version, now.failed!.why, now.failed!.isBare, now.before], ['1.0.0', '1.1.0', null, false, null]);
  // It may have been on its way to its agent.
  await until(() => w.chats().every(({ asked }) => asked > 0));
  const later = await w.begin('it goes on');
  await until(() => w.chats().some(({ id, asked }) => id === later && asked === 1));
  assert.deepEqual(w.chats().map(({ id, asked }) => [id, asked]), [[w.works, 1], [meanwhile, 1], [later, 1]], 'each message reached its agent once');
  assert.equal(noteIn(w.home)!.now.version, '1.0.0');
});

test('going back while the new version is still being tried is no failure of the one before; a second start changes nothing', isHere, async (t) => {
  const w = await world(t, 'new');
  await w.ask('/api/update', { to: 'newer' });
  await w.until(({ before }) => before === '1.0.0', '1.1.0');
  const second = w.start();
  await once(second, 'exit');
  assert.match(w.said(), /Another CinderTrack already works with the data/);
  assert.deepEqual([second.exitCode, stateIn(w.home), await w.version()], [69, 'trying', '1.1.0']);
  assert.equal(noteIn(w.home)!.now.version, '1.1.0');
  await w.ask('/api/update', { to: 'before' });
  const now = await w.until(({ newer, under }) => newer !== null && under === null, '1.0.0');
  assert.deepEqual([await w.version(), now.failed, now.before, w.core.exitCode], ['1.0.0', null, null, null]);
});

test('where all of it is killed while a version is tried, the next start goes on with the trial; and with the one before, where it was already sent back', isHere, async (t) => {
  const w = await world(t, 'new');
  await w.ask('/api/update', { to: 'newer' });
  await w.until(({ before }) => before === '1.0.0', '1.1.0');
  const kill = async (one: ReturnType<typeof spawn>) => {
    const { pid } = JSON.parse(fs.readFileSync(path.join(w.home, 'core.json'), 'utf8')) as { pid: number };
    const gone = once(one, 'exit');
    one.kill('SIGKILL');
    process.kill(pid, 'SIGKILL');
    await gone;
    await until(() => !signal(pid, 0));
    fs.rmSync(path.join(w.home, 'door.json'));
  };
  const comes = () => until(() => fs.existsSync(path.join(w.home, 'door.json')));
  await kill(w.core);
  const again = w.start();
  await comes();
  assert.deepEqual([await w.version(), stateIn(w.home)], ['1.1.0', 'trying']);
  assert.match(commandOf(again.pid!), /watch\.sh/);
  await kill(again);
  fs.writeFileSync(path.join(w.home, 'versions/state'), 'back\n');
  w.start();
  await comes();
  assert.deepEqual([await w.version(), (await w.restart())!.failed!.version, stateIn(w.home)], ['1.0.0', '1.1.0', 'stands']);
  assert.equal(noteIn(w.home)!.now.version, '1.0.0');
});

test('where the new version has changed the data beyond what the one before can read, that one has them as they were, and what came since is set aside', isHere, async (t) => {
  const w = await world(t, 'bare');
  await w.ask('/api/update', { to: 'newer' });
  const { before } = await w.until(({ newer, under }) => newer === null && under === null, '1.1.0');
  assert.equal(before, null, 'nobody is offered a way that does not go');
  const meanwhile = await w.begin('while it is tried');
  w.die();
  const now = await w.until(({ failed }) => failed !== null, 'back to 1.0.0');
  assert.deepEqual([await w.version(), now.failed!.isBare], ['1.0.0', true]);
  assert.deepEqual(w.chats().map(({ id }) => id), [w.works]);
  const aside = new DatabaseSync(path.join(w.home, 'cindertrack-newer.db'));
  assert.ok(aside.prepare('SELECT 1 FROM chats WHERE id = ?').get(meanwhile));
  aside.close();
  w.go();
  await until(() => w.chats()[0]!.state !== 'working');
});

test('one that cannot work with the data, or that npm does not bring, changes nothing, and it is said why', isHere, async (t) => {
  const w = await world(t, 'broken');
  const { secret } = w.note();
  const before = fs.readdirSync(w.home).sort();
  fs.writeFileSync(path.join(w.folder, 'no-npm'), '');
  await w.ask('/api/update', { to: 'newer' });
  assert.match((await w.until(({ failed }) => failed !== null, 'no npm')).failed!.why!, /npm could not fetch the new version: npm error network/);
  assert.deepEqual(fs.readdirSync(path.join(w.home, 'versions')), []);
  fs.rmSync(path.join(w.folder, 'no-npm'));
  await w.ask('/api/update', { to: 'newer' });
  const { failed, under } = await w.until(({ failed }) => failed !== null && !failed.why!.includes('npm'), 'a step that does not go');
  assert.deepEqual([failed!.why, under, w.note().secret], ['no such table: nowhere', null, secret]);
  assert.deepEqual(fs.readdirSync(path.join(w.home, 'versions')), ['1.1.0'], 'the folder in which it was tried is gone');
  assert.deepEqual(fs.readdirSync(w.home).sort(), [...before, 'versions'].sort());
  assert.equal(w.chats()[0]!.state, 'working');
});

test('a build of one\'s own takes the same way: a good one goes over with the restart, a broken one gives way to the build before', isHere, async (t) => {
  // As `run.sh` starts it, from the sources.
  const [sources, home] = [path.join(place, 'old-sources'), fs.realpathSync(fs.mkdtempSync('/tmp/ct-s-'))];
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CINDERTRACK_HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1', CINDERTRACK_TEST_HOLDS: '500', CINDERTRACK_TEST_RELEASES: undefined };
  const core = spawn(process.execPath, [path.join(sources, 'start.mjs')], { env, stdio: ['ignore', 'ignore', 'ignore'] });
  t.after(async () => {
    core.kill('SIGTERM');
    if (core.exitCode === null) await once(core, 'exit');
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const at = (name: string) => path.join(home, name);
  await until(() => fs.existsSync(at('door.json')));
  const note = () => JSON.parse(fs.readFileSync(at('door.json'), 'utf8')) as { address: string; secret: string };
  const post = async (where: string, body: object, key: string) => (await fetch(`${note().address}${where}`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) })).json();
  const { token } = await post('/api/pair', { code: (await post('/api/codes', {}, note().secret)).code }, note().secret);
  const program = () => (JSON.parse(fs.readFileSync(at('core.json'), 'utf8')) as { pid: number }).pid;
  const anew = async () => {
    const { secret } = note();
    await promisify(execFile)(process.execPath, [path.join(sources, 'build.mjs')]);
    await post('/api/restart', { when: 'now' }, token);
    // The one that ends takes its note away, maybe between a look and the reading.
    await until(() => { try { return note().secret !== secret; } catch { return false; } });
  };
  const first = program();
  assert.equal(first, core.pid);
  fs.appendFileSync(path.join(sources, 'core/main.ts'), '\n// a good one\nexport {};\n');
  await anew();
  await until(() => stateIn(home) === 'stands');
  const second = program();
  assert.notEqual(second, first, 'the watcher is where the core was');
  const wellBuilt = commandOf(second);
  dies(sources);
  fs.writeFileSync(at('die'), '');
  await anew();
  await until(() => noteIn(home)?.failed !== null && fs.existsSync(at('door.json')) && program() !== second);
  assert.equal(commandOf(program()), wellBuilt, 'the build that was good, from its own folder');
  assert.equal(stateIn(home), 'stands');
  assert.equal(core.exitCode, null);
});
