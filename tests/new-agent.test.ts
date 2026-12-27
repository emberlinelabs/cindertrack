// An agent nobody has heard of is taken in by one file, and a whole chat runs with it. What is started here is the real core with its real
// runners; the agent is a program of ten lines that speaks a language of its own.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { adapterIds } from '../adapters/index.ts';
import { readCard } from '../adapters/lines/card.ts';
import { endRunners } from '../core/chats/tests/world.ts';
import { openStore } from '../core/store/open.ts';
import { Reader, until } from '../core/tests/house.ts';
import { newId } from '../protocol/ids.ts';

const root = path.join(import.meta.dirname, '..');
const world = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-new-')));
const [home, data, shop, bin] = ['home', 'data', 'shop', 'bin'].map((name) => path.join(world, name)) as [string, string, string, string];
for (const folder of [home, data, shop, bin, path.join(home, '.lantern')]) mkdirSync(folder, { recursive: true });
let core: ChildProcess | null = null;
after(() => {
  core?.kill('SIGKILL');
  endRunners(data);
  rmSync(world, { recursive: true, force: true, maxRetries: 5 });
});

writeFileSync(path.join(bin, 'lantern'), `#!${process.execPath}
const fs = require('node:fs');
const words = process.argv.slice(2);
if (words[0] === '--version') { console.log('lantern 7.1.0'); process.exit(0); }
if (words[0] === 'models') { console.log('dim\\nbright'); process.exit(0); }
const known = words.indexOf('--thread') < 0 ? null : words[words.indexOf('--thread') + 1];
const thread = known || 'th-' + process.pid;
const memory = '${world}/' + thread;
const message = fs.readFileSync(0, 'utf8').split('\\n\\n').at(-1);
const before = known ? fs.readFileSync(memory, 'utf8') : '';
fs.writeFileSync(memory, before + message + '|');
const say = (kind, more) => console.log(JSON.stringify({ kind, ...more }));
say('lit', { thread });
if (message === 'write') {
  say('doing', { step: 'a1', what: 'scribble', with: { path: 'note.md', content: 'hi' } });
  fs.writeFileSync('note.md', 'hi');
  say('did', { step: 'a1', well: true });
}
say('glow', { warmth: 3 });
say('speaks', { words: before ? 'You said ' + before : 'ok' });
say('out', { tokens: { in: 7, out: 2 } });
`);
chmodSync(path.join(bin, 'lantern'), 0o755);

const card = {
  name: 'lantern', label: 'Lantern', speaks: 'lines', program: ['lantern'],
  mark: { path: 'M4 4h16v16H4z', box: 24, colour: '#ffaa00' },
  install: { address: 'https://lantern.example/get' },
  begin: [{ put: 'permission' }, { put: 'model', as: ['--model', '{}'] }],
  goOn: ['--thread', { put: 'session' }, { put: 'permission' }, { put: 'model', as: ['--model', '{}'] }],
  session: 'theirs', permissions: { read: ['--look'], free: ['--all'] }, models: { ask: ['models'] }, kindOf: 'kind',
  rules: [
    { when: { kind: 'lit' }, then: 'identity', session: 'thread' },
    { when: { kind: 'speaks' }, then: 'words', text: 'words' },
    { when: { kind: 'doing' }, then: 'act', id: 'step', name: 'what', input: 'with' },
    { when: { kind: 'did' }, then: 'act-over', id: 'step', failed: { well: false } },
    { when: { kind: 'out' }, then: 'used', input: 'tokens.in', output: 'tokens.out' },
    { when: { kind: 'out' }, then: 'over' },
  ],
  tools: { scribble: 'edit' },
  places: { person: { instructions: ['~/.lantern/RULES.md'], servers: { file: '~/.lantern/servers.json', at: ['servers'] } }, project: { instructions: ['LANTERN.md'], skills: ['.lantern/skills'] } },
};

async function start(): Promise<{ address: string; token: string }> {
  const child = (core = spawn(process.execPath, [path.join(root, 'core/main.ts')], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, CINDERTRACK_HOME: data, CINDERTRACK_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  }));
  let said = '';
  child.stdout!.on('data', (text) => (said += text));
  while (!said.includes('\n')) await once(child.stdout!, 'data');
  const { address, secret } = JSON.parse(readFileSync(path.join(data, 'door.json'), 'utf8'));
  const { code } = (await ask(address, '/api/codes', { body: {}, token: secret })).body;
  const { token } = (await ask(address, '/api/pair', { body: { code, name: 'Test' } })).body;
  return { address, token };
}
async function ask(address: string, where: string, { token, body, method = body ? 'POST' : 'GET', headers = {} }: { token?: string; body?: object; method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: any }> {
  const response = await fetch(address + where, { method, headers: { 'content-type': 'application/json', ...headers, ...(token && { authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}

test('one card is enough: tried, kept, listed with its mark, models, files and settings, and a whole chat runs with it', async () => {
  const store = openStore(path.join(data, 'cindertrack.db'));
  store.projects.add({ id: 'p', name: 'Shop', path: shop, missing: false });
  store.close();
  let { address, token } = await start();
  const get = async (where: string) => (await ask(address, where, { token })).body;
  const add = (more: object, change: object = {}) => ask(address, '/api/agents', { token, body: { card: { ...card, ...change }, ...more } });
  const isListed = async () => (await get('/api/agents')).agents.some((agent: { id: string }) => agent.id === 'own:lantern');

  // Read only: what will be started is shown, and nothing is.
  const looked = await add({});
  assert.deepEqual([looked.body.program, looked.body.kept, looked.body.label], [path.join(bin, 'lantern'), false, 'Lantern']);
  assert.deepEqual(readdirSync(world).filter((name) => name.startsWith('th-')), []);
  assert.equal(await isListed(), false);
  // One that cannot be used is refused with the reason, and not kept.
  const wrong = await add({ try: true }, { permissions: {} });
  assert.deepEqual([wrong.status, wrong.body.error.code], [400, 'bad-card']);
  const deaf = await add({ try: true }, { rules: [{ when: { kind: 'speaks' }, then: 'nothing' }, { when: { kind: 'x' }, then: 'words', text: 'x' }, ...card.rules.filter(({ then }) => then !== 'words')] });
  assert.deepEqual(deaf.body.broken, ['The turn was done, and no words of an answer were found.']);
  assert.equal(await isListed(), false);

  const tried = await add({ try: true });
  assert.deepEqual([tried.body.broken, tried.body.said, tried.body.kept], [[], 'ok', true]);
  assert.deepEqual(tried.body.notes, ['Lines or tools that no rule knows, shown as they are: glow']);

  const itself = async () => (await get('/api/agents')).agents.find((agent: { id: string }) => agent.id === 'own:lantern');
  let listed = await itself();
  // It is asked by itself for its version and its models, and the list answers meanwhile.
  while (listed.state === 'looking') listed = await itself();
  assert.deepEqual([listed.mark, listed.install, listed.abilities.resume, listed.abilities.permissions], [card.mark, card.install, true, ['read', 'free']]);
  assert.deepEqual([listed.installed, listed.version, listed.models.map(({ id }: { id: string }) => id)], [true, '7.1.0', ['dim', 'bright']]);
  assert.deepEqual([listed.own, listed.notices], [{ name: 'lantern', command: 'lantern <permission> <model>', isCard: true }, []]);

  // Its own files, seen and changed like those of any other.
  const files = (await get('/api/agent-files/agents?project=p')).filter(({ id }: { id: string }) => id === 'own:lantern');
  assert.deepEqual(files.map(({ side, instructions }: any) => [side, instructions]), [['person', true], ['project', true]]);
  const rules = { path: path.join(home, '.lantern/RULES.md'), version: null, text: 'Burn low.' };
  assert.equal((await ask(address, '/api/agent-files/text', { token, body: rules })).status, 200);
  assert.equal(readFileSync(rules.path, 'utf8'), 'Burn low.');
  const spot = { agent: 'own:lantern', side: 'person', name: 'tools' };
  assert.equal((await ask(address, '/api/agent-files/servers', { token, body: { spot, version: null, server: { command: 'x' } } })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path.join(home, '.lantern/servers.json'), 'utf8')), { servers: { tools: { command: 'x' } } });

  // A chat, a core that is killed in between, and the chat goes on where it was.
  const chatId = newId();
  const message = (text: string) => ({ id: newId(), text, files: [] });
  let reader = new Reader(Number(new URL(address).port), token, chatId, null);
  const does = (action: object) => reader.send({ type: 'do', id: newId(), action } as never);
  const rows = (kind: string) => (reader.seen() as any[]).filter((row) => row.kind === kind);
  const over = (count: number) => until(() => rows('turn').filter(({ body }) => body.how !== 'running').length === count, `${count} turns`);
  await until(() => reader.of('lists').length > 0);
  does({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'own:lantern', options: { model: 'bright', effort: null, permission: 'read', fast: false }, message: message('write'), ownFolder: false });
  await until(() => reader.chats.has(chatId));
  reader.socket.close();
  reader = new Reader(Number(new URL(address).port), token, chatId, null);
  await over(1);
  assert.equal(readFileSync(path.join(shop, 'note.md'), 'utf8'), 'hi');
  assert.deepEqual(rows('act').map(({ body }) => [body.act.kind, body.state]), [['change', 'ok'], ['other', 'ok']]);
  assert.deepEqual(rows('words').map(({ body }) => [body.who, body.text]), [['person', 'write'], ['agent', 'ok']]);
  assert.deepEqual(rows('turn')[0].body.used, { input: 7, cacheRead: 0, cacheWritten: 0, output: 2 });

  const gone = once(core!, 'exit');
  core!.kill('SIGKILL');
  await gone;
  endRunners(data);
  ({ address, token } = await start());
  assert.equal(await isListed(), true);
  reader = new Reader(Number(new URL(address).port), token, chatId, null);
  await until(() => reader.of('rows').length > 0);
  does({ type: 'send', chatId, message: message('and now?') });
  await over(2);
  assert.equal(rows('words').at(-1).body.text, 'You said write|');
  reader.socket.close();

  assert.equal((await ask(address, '/api/agents/cards/lantern', { token, method: 'DELETE' })).status, 200);
  assert.equal(await isListed(), false);
});

test('a card among those of the app is an agent, without a word about it in any code', () => {
  const folder = path.join(root, 'adapters/lines/cards');
  const names = readdirSync(folder).map((file) => readCard(JSON.parse(readFileSync(path.join(folder, file), 'utf8'))).name);
  assert.ok(names.length > 0 && names.every((name) => adapterIds().includes(name)));
});

// The marks (`web/parts/logos/`) are a table by id; the pages with made-up rows are no part of the app.
test('nothing outside adapters/ names an agent', () => {
  // Two are common words, and are left to the other test of borders.
  const ids = adapterIds().filter((id) => id !== 'cursor' && id !== 'continue' && id !== 'scripted').join('|');
  const named = new RegExp(`(['"\`])(?:${ids})\\1`);
  const files = globSync('{core,runner,protocol,web,shells}/**/*.{ts,tsx}', { cwd: root }).filter((file) => !/\.test\.tsx?$|\/tests\/|\/dist\/|\/show[^/]*$/.test(file));
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((file) => named.test(readFileSync(path.join(root, file), 'utf8'))), []);
});
