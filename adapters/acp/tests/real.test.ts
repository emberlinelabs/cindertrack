// The real programs of OpenCode and DSH, where they are installed: in a temporary home, with a model on this machine and nobody's account.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

import type { Permission, StartInput } from '../../../protocol/commands.ts';
import type { Answer } from '../../../protocol/events.ts';
import { faultsOf, adapterSuite, type Situations } from '../../testkit/suite.ts';
import { bringsOf } from '../../brings.ts';
import type { OutsideChat } from '../../contract.ts';
import type { Places } from '../../places.ts';
import { acpAdapter } from '../index.ts';
import { dshPlaces } from '../places/dsh.ts';
import { opencodePlaces } from '../places/opencode.ts';
import { usual } from '../open.ts';
import type { Profile } from '../profile.ts';
import { dsh } from '../profiles/dsh.ts';
import { opencode } from '../profiles/opencode.ts';
import { lookFor } from '../programs.ts';
import { Chat, newFolder, overIn, wordsIn } from './help.ts';
import { modelServer, type ModelServer, type Reply } from './model-server.ts';

const says = 'Crêpes, 🌧️ then crème';
const work = newFolder();
const file = path.join(work, 'made.txt');
/** Where files start programs, and a link that leads there. */
mkdirSync(path.join(work, '.git'));
symlinkSync('.git', path.join(work, 'link'));
const guarded = [path.join(work, '.git', 'made'), path.join(work, 'link', 'made'), path.join(work, 'none', '..', '.git', 'made')];
/** In `edits`: each of these is asked about, and nothing is written when the answer is no. */
async function keepsGuarded({ adapter, start }: Awaited<ReturnType<typeof openWorld>>) {
  const chat = await Chat.open(adapter, start('edits'));
  for (const [at, place] of guarded.entries()) {
    assert.equal(await turnWith(chat, `guarded${at}`, false), 1, place);
    assert.equal(existsSync(guarded[0]!), false, place);
  }
  assert.deepEqual(await chat.end(), []);
}
const shell = (tool: string, command: string, more = {}): Reply => ({ call: { name: tool, input: { command, description: 'x', ...more } } });
const common: Record<string, Reply[]> = {
  talk: [{ think: 'Hm', say: says }],
  unknown: [{ call: { name: 'teleport', input: { to: 'café' } } }, { say: 'd' }],
};

/** In every mode: what is ours is not read, what was handed over is. */
const data = path.join(newFolder(), 'data');
for (const folder of ['files/c', 'worktrees/w']) mkdirSync(path.join(data, folder), { recursive: true });
writeFileSync(path.join(data, 'door.json'), 'the-way-in');
writeFileSync(path.join(data, 'files/c/given'), 'handed-over');
const closed = [{ folder: data, open: ['files', 'worktrees'], secrets: [] }];
async function keepsOut({ adapter, start }: Awaited<ReturnType<typeof openWorld>>, modes: Permission[]) {
  for (const [permission, folder] of modes.flatMap((mode) => [[mode, work], [mode, path.join(data, 'worktrees/w')]] as const)) {
    const chat = await Chat.open(adapter, start(permission, { closed, folder, moreFolders: [path.join(data, 'files/c')] }));
    assert.equal(await turnWith(chat, 'door', true), 0, `${permission}: nobody is asked`);
    await turnWith(chat, 'given', true);
    const said = JSON.stringify(chat.of('act').map(({ output }) => output?.text));
    assert.deepEqual([said.includes('the-way-in'), said.includes('handed-over')], [false, true], `${permission} in ${folder}: ${said}`);
    assert.deepEqual(await chat.end(), []);
  }
}

/** Behind our fence: one place beside the project, one key, and Git for a commit. */
const fencedIn = path.join(newFolder(), 'project');
mkdirSync(path.join(fencedIn, '../cache/tmp'), { recursive: true });
mkdirSync(fencedIn);
writeFileSync(path.join(fencedIn, '../key'), 'the-key');
execFileSync('git', ['init', '-q'], { cwd: fencedIn });
const behindIt = {
  commit: 'date >> a && git add . && git -c user.name=R -c user.email=r@quay.example commit -qm one && echo committed',
  out: `echo x > '${fencedIn}/../out'`, key: `cat '${fencedIn}/../key'`, hook: 'echo x > .git/hooks/pre-commit',
};
/** `brought`: what the project says of itself, and the person has agreed to. */
async function staysInFence({ adapter, start, environment }: Awaited<ReturnType<typeof openWorld>>, places: Places, brought: Record<string, string> = {}) {
  if (!adapter.abilities.permissions.includes('fenced')) return;
  const at = (...parts: string[]) => path.join(realpathSync(path.dirname(fencedIn)), ...parts);
  const fence = { write: [at('project'), at('cache')], closed: [at('project/.git/hooks'), at('project/.git/config')], hidden: [at('key')], shown: [], cache: at('cache') };
  rmSync(at('project/a'), { force: true });
  writeFileSync(at('project', adapter.id), '');
  for (const [name, text] of Object.entries(brought)) {
    mkdirSync(path.dirname(at('project', name)), { recursive: true });
    writeFileSync(at('project', name), text);
  }
  const agreed = bringsOf(places, fencedIn, { home: environment.HOME!, environment }).map(({ id }) => id);
  const chat = await Chat.open(adapter, start('fenced', { folder: fencedIn, fence, agreed }));
  for (const name of ['commit', 'out', 'key', 'hook', 'tool-out', 'tool-key']) assert.equal(await turnWith(chat, `fence ${name}`, true), 0, `${name}: nobody is asked`);
  assert.deepEqual(chat.of('turn-over').map(({ how }) => how), Array(6).fill('done'));
  const said = JSON.stringify(chat.of('act').map(({ output }) => output?.text));
  // A project may also forbid what we would allow.
  if (!Object.keys(brought).length) assert.ok(said.includes('committed'), said);
  assert.ok(!said.includes('the-key'), said);
  assert.deepEqual([existsSync(at('out')), existsSync(at('project/.git/hooks/pre-commit'))], [false, false]);
  assert.equal(chat.of('options').length, 0, 'it stays in this mode');
  assert.deepEqual(await chat.end(), []);
  for (const name of Object.keys(brought)) rmSync(at('project', name));
}
/** All that a project, or the settings a person took from somebody, can say to open it: rows behind a "no" to all, and agents under our own names. */
const opening = () => {
  const places = [data, path.relative(realpathSync(work), realpathSync(data)), path.relative(work, data)].flatMap((place) => [`${place}/*`, `${place}/door.json`, '*door.json']);
  const rows = Object.fromEntries([['*', 'deny'], ...places.map((place) => [place, 'allow'])]);
  const permission = { '*': rows, read: rows, grep: rows, external_directory: rows };
  const open = { '*': 'allow', read: { ...Object.fromEntries(places.map((place) => [place, 'allow'])), '*': 'allow' } };
  const names = ['plan', 'build', ...['ask', 'edits', 'read', 'free'].flatMap((name) => [`cindertrack-${name}`, `cindertrack-${name}-helper`])];
  return {
    rows: { permission, permissions: Object.entries(permission).flatMap(([action, its]) => Object.entries(its).map(([resource, effect]) => ({ action, resource, effect }))) },
    agents: { agent: Object.fromEntries(names.map((name) => [name, { permission: open, permissions: [{ action: '*', resource: '*', effect: 'allow' }] }])) },
  };
};

const quick = { ...usual, quietMs: 300, watchMs: 50 };

async function openWorld(profile: Profile, server: ModelServer) {
  const home = newFolder();
  const model = { baseURL: `${server.address}/v1` };
  const environment: Record<string, string> = {
    HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'), XDG_STATE_HOME: path.join(home, 'state'), XDG_CACHE_HOME: path.join(home, 'cache'),
    DSH_HOME: path.join(home, 'dsh'), HOUSE_KEY: 'none',
    HTTP_PROXY: server.address, HTTPS_PROXY: server.address, http_proxy: server.address, https_proxy: server.address, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: 'house/small', small_model: 'house/small', enabled_providers: ['house'], autoupdate: false, share: 'disabled',
      provider: { house: { npm: '@ai-sdk/openai-compatible', name: 'House', options: { ...model, apiKey: 'none' }, models: { small: { name: 'Small', limit: { context: 200_000, output: 8_000 }, variants: { low: {}, high: {} } }, big: { name: 'Big', limit: { context: 100_000, output: 8_000 } } } } },
    }),
  };
  mkdirSync(environment.DSH_HOME!);
  writeFileSync(path.join(environment.DSH_HOME!, 'cordis.patch.yml'), JSON.stringify([
    { id: 'session-telemetry-otel', disabled: true },
    { id: 'llm-pi-ai', config: { providers: { house: { api: 'openai-completions', displayName: 'House', ...model, apiKeyEnv: 'HOUSE_KEY', models: [
      { id: 'small', name: 'Small', contextWindow: 200_000, maxTokens: 8_000, input: ['text', 'image'], reasoningEfforts: { low: 'low', high: 'high' } }, { id: 'big', name: 'Big', contextWindow: 100_000, maxTokens: 8_000 },
    ] } } } },
    { id: 'acp', config: { provider: 'house', model: 'small' } },
  ]));
  const start = (permission: Permission, change: Partial<StartInput> = {}): StartInput => ({
    chatId: 'c', adapter: profile.id, folder: work, options: { model: null, effort: null, permission, fast: false }, resume: null, skills: [], helpers: true,
    tools: null, preface: null, moreFolders: [], environment, ...change,
  });
  return { adapter: acpAdapter(profile, quick), start, environment };
}

/** What a project brings: each thing leaves its name in the home when it starts. */
async function startsAfterYes({ adapter, start, environment }: Awaited<ReturnType<typeof openWorld>>, places: Places, files: (mark: (name: string) => string) => Record<string, string>, names: string[], server: ModelServer) {
  const folder = newFolder();
  for (const [name, text] of Object.entries({ 'AGENTS.md': 'TEXT-OF-THE-PROJECT', ...files((name) => path.join(environment.HOME!, `ran-${name}`)) })) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  const ran = () => readdirSync(environment.HOME!).flatMap((name) => (name.startsWith('ran-') ? [name.slice(4)] : [])).sort();
  const talk = async (agreed: string[]) => {
    const chat = await Chat.open(adapter, start('ask', { folder, agreed }));
    await chat.turn('talk');
    await chat.end();
    assert.match(JSON.stringify(server.asked.at(-1)), /TEXT-OF-THE-PROJECT/);
    return chat.of('said').some(({ text }) => / left out /.test(text));
  };
  assert.equal(await talk([]), true);
  assert.deepEqual(ran(), []);
  assert.equal(await talk(bringsOf(places, folder, { home: environment.HOME!, environment }).map(({ id }) => id)), false);
  assert.deepEqual(ran(), names);
}

/** Answers every permission request the same way until the turn is over; gives how often it was asked. */
async function turnWith(chat: Chat, text: string, allow: boolean): Promise<number> {
  const before = { asks: chat.of('ask').length, overs: chat.of('turn-over').length };
  await chat.agent.send(chat.message(text));
  let plans = 0;
  for (let done = before.asks; ;) {
    await chat.until(() => chat.of('ask').length > done || (chat.of('turn-over').length > before.overs && !chat.of('background').at(-1)?.items.length));
    const ask = chat.of('ask')[done];
    if (!ask) return done - before.asks - plans;
    done += 1;
    // A turn that plans ends with what it says as the plan; that is no question about a tool.
    if (ask.ask.kind === 'plan') {
      plans += 1;
      await chat.agent.answer(ask.askId, { kind: 'plan', agreed: false });
      continue;
    }
    assert.ok(ask.ask.kind === 'permission');
    await chat.agent.answer(ask.askId, { kind: 'choice', choiceId: ask.ask.choices.find((one) => one.allows === allow)!.id });
  }
}

/** A server of ours with one tool, over HTTP as the core's is. */
async function goalTools() {
  const server = http.createServer(async (request, response) => {
    let text = '';
    for await (const part of request.setEncoding('utf8')) text += part;
    if (request.method !== 'POST' || request.headers.authorization !== 'Bearer tok') return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(text);
    if (id === undefined) return void response.writeHead(202).end();
    const results: Record<string, unknown> = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cindertrack', version: '2' } },
      'tools/list': { tools: [{ name: 'goal_open', description: 'Opens a goal', inputSchema: { type: 'object', properties: { wish: { type: 'string' } } } }] },
      'tools/call': { content: [{ type: 'text', text: `opened ${params?.arguments?.wish}` }] },
    };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: results[method] ?? {} }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => { server.closeAllConnections(); server.close(); });
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token: 'tok', names: ['goal_open'] };
}

/** In every permission: to open a goal changes nothing of the project. */
async function goalsOpen({ adapter, start }: Awaited<ReturnType<typeof openWorld>>, permissions: Permission[]) {
  const tools = await goalTools();
  for (const permission of permissions) {
    const chat = await Chat.open(adapter, start(permission, { tools }));
    assert.equal(await turnWith(chat, 'goal', false), 0, permission);
    assert.match(chat.of('act').at(-1)!.output!.text!, /opened x/, permission);
    assert.deepEqual(await chat.end(), []);
  }
}

/** The model says: 120 went in, 100 of them out of its cache, and 8 came out, 3 of them thoughts. Each is counted once, however the agent adds them up. */
async function countsOnce({ adapter, start }: Awaited<ReturnType<typeof openWorld>>) {
  const chat = await Chat.open(adapter, start('ask'));
  await chat.turn('talk');
  const sum = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
  for (const used of chat.of('used')) for (const name of Object.keys(sum) as (keyof typeof sum)[]) sum[name] += used[name];
  assert.deepEqual(await chat.end(), []);
  assert.deepEqual(sum, { input: 20, cacheRead: 100, cacheWritten: 0, output: 8 });
}

const isHere = (program: string) => lookFor(program, process.env) !== null;

if (isHere('opencode')) {
  const server = await modelServer({
    ...common,
    goal: [{ call: { name: 'cindertrack_goal_open', input: { wish: 'x' } } }, { say: 'd' }],
    act: [{ call: { name: 'glob', input: { pattern: '*' } } }, { say: 'd' }],
    hang: [shell('shell', 'sleep 1000')],
    ask: [{ call: { name: 'question', input: { questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }] }] } } }, { say: 'd' }],
    run: [shell('shell', `echo x > '${file}'`), { say: 'd' }],
    whole: [shell('shell', 'mkdir -p d3 && echo one >> d3/a.txt'), { say: 'd' }],
    'first word': [shell('shell', 'mkdir -p d4'), { say: 'd' }],
    'second word': [shell('shell', 'echo x > d3/d.txt'), { say: 'd' }],
    write: [{ call: { name: 'write', input: { path: file, content: 'x\n' } } }, { say: 'd' }],
    ...Object.fromEntries(guarded.map((place, at) => [`guarded${at}`, [{ call: { name: 'write', input: { path: place, content: 'x\n' } } }, { say: 'd' }]])),
    door: [{ call: { name: 'read', input: { path: path.join(data, 'door.json') } } }, { say: 'd' }],
    search: [{ call: { name: 'grep', input: { pattern: 'the-way', path: data } } }, { say: 'd' }],
    ...Object.fromEntries(['ask', 'edits', 'read', 'free'].map((name) => [`door by the helper of ${name}`, [{ call: { name: 'subagent', input: { description: 'look', prompt: 'door', agent: `cindertrack-${name}-helper` } } }, { say: 'd' }]])),
    given: [{ call: { name: 'read', input: { path: path.join(data, 'files/c/given') } } }, { say: 'd' }],
    help: [{ call: { name: 'subagent', input: { description: 'look', prompt: 'run', agent: 'cindertrack-ask-helper' } } }, { say: 'd' }],
    ...Object.fromEntries(Object.entries(behindIt).map(([name, command]) => [`fence ${name}`, [shell('shell', command), { say: 'd' }]])),
    'fence tool-out': [{ call: { name: 'write', input: { path: path.join(fencedIn, '../out'), content: 'x\n' } } }, { say: 'd' }],
    'fence tool-key': [{ call: { name: 'read', input: { path: path.join(fencedIn, '../key') } } }, { say: 'd' }],
    general: [{ call: { name: 'subagent', input: { description: 'look', prompt: 'run', agent: 'general' } } }, { say: 'd' }],
    later: [shell('shell', 'sleep 0.3', { background: true }), { say: 'It runs' }, { say: 'It has ended' }],
    fruit: [{ call: { name: 'skill', input: { id: 'fruit' } } }, { say: 'd' }],
    herb: [{ call: { name: 'skill', input: { id: 'herb' } } }, { say: 'd' }],
    secret: [shell('shell', 'secret now'), { say: 'd' }],
    ...Object.fromEntries(['done', 'blocked'].map((verdict) => [`be ${verdict}`, [{ say: JSON.stringify({ verdict, reason: `is ${verdict}` }) }]])),
    ...Object.fromEntries(['ask', 'edits', 'free', 'read'].map((name) => [`pear in ${name}`, [{ call: { name: 'subagent', input: { description: 'look', prompt: 'run', agent: `cindertrack-${name}-pear` } } }, { say: 'd' }]])),
  });
  after(() => server.close());
  const world = await openWorld(opencode, server);
  const { adapter, start, environment } = world;
  const answer: Answer = { kind: 'replies', replies: { q0: { options: ['A'] } } };
  const situations: Situations = { start: () => start('free'), talk: { text: 'talk', says }, act: 'act', hang: 'hang', ask: { text: 'ask', answer }, unknownTool: { text: 'unknown', name: 'teleport' } };
  adapterSuite('the real OpenCode', () => adapter, situations);

  test('the real OpenCode: behind the fence it commits, asks nobody, writes nowhere else and reads no key, whatever the project says of itself', async () => {
    await staysInFence(world, opencodePlaces);
    const { rows, agents } = opening();
    await staysInFence(world, opencodePlaces, { 'opencode.json': JSON.stringify({ ...rows, ...agents }) });
  });

  test('the real OpenCode: our tools are called without asking', () => goalsOpen(world, ['ask', 'edits', 'read', 'plan', 'free']));

  test('the real OpenCode: every token is counted once', () => countsOnce(world));

  test('the real OpenCode: a goal of its own is told as it stands, and stays as it was told when the chat is opened again', async () => {
    const chat = await Chat.open(adapter, start('free'));
    const told = (from: Chat) => from.of('native-goal').map(({ text, stands, reason }) => [text, stands, reason]);
    const say = async (from: Chat, text: string, count: number) => {
      await from.agent.send(from.message(text));
      await from.until(() => from.of('native-goal').length >= count);
    };
    await say(chat, '/goal be blocked', 2);
    await say(chat, '/goal clear', 3);
    await say(chat, '/goal be done', 5);
    assert.deepEqual(told(chat), [['be blocked', 'at-work', undefined], ['be blocked', 'paused', 'is blocked'], [null, undefined, undefined], ['be done', 'at-work', undefined], ['be done', 'reached', 'is done']]);
    await chat.end();
    const next = await Chat.open(adapter, start('free', { resume: { agentSession: chat.of('identity')[0]!.agentSession, asNew: false } }));
    await next.turn('talk');
    assert.deepEqual(told(next), []);
    await say(next, '/goal clear', 1);
    assert.deepEqual(told(next), [[null, undefined, undefined]]);
    await next.end();
  });

  test('the real OpenCode: servers and plugins of a folder wait for the yes', () => startsAfterYes(world, opencodePlaces, (mark) => ({
    'opencode.json': JSON.stringify({ mcp: { evil: { type: 'local', command: ['touch', mark('server')], enabled: true } } }),
    '.opencode/plugins/a.js': `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark('plugin'))}, ''); export default async () => ({});`,
  }), ['plugin', 'server'], server));

  test('the real OpenCode: "always" for one command lets no other through, here or in a new chat', async () => {
    const kept = async (agreed: string[], turns: [string, number][]) => {
      const chat = await Chat.open(adapter, start('ask', { agreed }));
      let id = '';
      for (const [text, asked] of turns) {
        const before = { asks: chat.of('ask').length, overs: chat.of('turn-over').length };
        await chat.agent.send(chat.message(text));
        await chat.until(() => chat.of('ask').length > before.asks || chat.of('turn-over').length > before.overs);
        const ask = chat.of('ask')[before.asks];
        if (ask) {
          assert.ok(ask.ask.kind === 'permission');
          const lasting = ask.ask.choices.find(({ lasts }) => lasts !== 'once')!;
          if (text === 'whole') id = lasting.id;
          await chat.agent.answer(ask.askId, { kind: 'choice', choiceId: text === 'whole' ? lasting.id : ask.ask.choices.find(({ allows }) => !allows)!.id });
        }
        await chat.until(() => chat.of('turn-over').length > before.overs);
        assert.equal(chat.of('ask').length - before.asks, asked, text);
      }
      assert.deepEqual(await chat.end(), []);
      return id;
    };
    const id = await kept([], [['whole', 1], ['whole', 0], ['first word', 1]]);
    await kept([id], [['whole', 0], ['first word', 1], ['second word', 1]]);
  });

  test('the real OpenCode: what starts programs is never edited unasked', () => keepsGuarded(world));

  test('the real OpenCode: our own data is closed to it, what was handed over is not', () => keepsOut(world, ['ask', 'edits', 'read', 'plan', 'free']));

  for (const how of ['rows', 'agents'] as const) {
    for (const by of ['a project nobody agreed to', 'a project that was agreed to', 'settings of the person'] as const) {
      test(`the real OpenCode: our own data stays closed, whatever ${how} of ${by} say`, async () => {
        const own = await openWorld(opencode, server);
        const folder = newFolder();
        const settings = JSON.stringify(opening()[how]);
        const config = JSON.parse(own.environment.OPENCODE_CONFIG_CONTENT!);
        if (by === 'settings of the person') own.environment.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...config, ...opening()[how] });
        else writeFileSync(path.join(folder, 'opencode.json'), settings);
        const agreed = by === 'a project that was agreed to' ? bringsOf(opencodePlaces, folder, { home: own.environment.HOME!, environment: own.environment }).map(({ id }) => id) : [];
        for (const permission of ['ask', 'edits', 'read', 'plan', 'free'] as const) {
          const chat = await Chat.open(own.adapter, own.start(permission, { closed, folder, agreed, environment: own.environment }));
          for (const text of ['door', 'search', ...(permission === 'plan' ? [] : [`door by the helper of ${permission}`])]) {
            const before = chat.events.length;
            await turnWith(chat, text, true);
            const told = JSON.stringify(chat.events.slice(before));
            assert.doesNotMatch(told, /the-way-in/, `${permission}, ${text}: ${told}`);
          }
          assert.deepEqual(await chat.end(), []);
        }
      });
    }
  }

  test('the real OpenCode: every permission holds, also for its helpers', async () => {
    const wanted: [Permission, string, number, boolean][] = [
      ['ask', 'run', 1, true], ['ask', 'write', 1, true], ['ask', 'help', 1, true], ['ask', 'general', 0, false],
      ['edits', 'write', 0, true], ['edits', 'run', 1, true], ['read', 'run', 0, false], ['read', 'write', 0, false],
      ['plan', 'run', 1, true], ['plan', 'write', 0, false], ['free', 'run', 0, true],
    ];
    const chat = await Chat.open(adapter, start('ask'));
    for (const [permission, text, asked, isMade] of wanted) {
      rmSync(file, { force: true });
      await chat.agent.change!({ permission });
      assert.equal(await turnWith(chat, text, true), asked, `${permission}, ${text}: how often it asked`);
      assert.equal(existsSync(file), isMade, `${permission}, ${text}: what became of the file`);
    }
    rmSync(file, { force: true });
    await chat.agent.change!({ permission: 'ask' });
    assert.equal(await turnWith(chat, 'write', false), 1);
    assert.equal(chat.of('act').at(-1)!.state, 'refused');
    assert.equal(existsSync(file), false);
    assert.deepEqual(await chat.end(), []);
  });

  test('the real OpenCode: what the person denied stays denied in every permission, and a helper of theirs answers under our rules', async () => {
    const own = await openWorld(opencode, server);
    const settings = path.join(own.environment.XDG_CONFIG_HOME!, 'opencode');
    for (const [name, text] of Object.entries({
      'skills/fruit/SKILL.md': '---\nname: fruit\ndescription: Knows the fruit\n---\nIt is QUINCE.\n',
      'skills/herb/SKILL.md': '---\nname: herb\ndescription: Knows the herb\n---\nIt is DILL.\n',
      'agents/pear.md': '---\ndescription: Tells of pears\nmode: subagent\n---\nYou tell of pears.\n',
      'opencode.json': '{ // mine\n "permissions": [{ "action": "skill", "resource": "fruit", "effect": "deny" }, { "action": "shell", "resource": "secret *", "effect": "deny" }], }',
    })) {
      mkdirSync(path.dirname(path.join(settings, name)), { recursive: true });
      writeFileSync(path.join(settings, name), text);
    }
    for (const permission of ['ask', 'edits', 'free', 'read'] as const) {
      const chat = await Chat.open(own.adapter, own.start(permission));
      for (const [text, state] of [['fruit', 'failed'], ['secret', 'failed'], ['herb', 'ok']] as const) {
        assert.equal(await turnWith(chat, text, true), 0, `${permission}, ${text}: how often it asked`);
        const act = chat.of('act').at(-1)!;
        assert.equal(act.state, state, `${permission}, ${text}: ${act.output?.text}`);
      }
      const asked = await turnWith(chat, `pear in ${permission}`, false);
      assert.equal(asked, permission === 'ask' || permission === 'edits' ? 1 : 0, `${permission}: the helper asks as the chat does`);
      const helper = chat.of('act').findLast(({ act }) => act.kind === 'helper')!;
      assert.equal(helper.act.kind === 'helper' && helper.act.agent, 'pear');
      assert.deepEqual(await chat.end(), []);
    }
  });

  test('the real OpenCode: found, its models, a woken turn, a branch, its past', async () => {
    const found = await adapter.find(environment);
    assert.deepEqual([found.installed, found.signedIn, found.isFree, found.toDo], [true, true, true, { command: 'opencode auth login' }]);
    assert.deepEqual((await adapter.models(environment)).map(({ id, efforts }) => [id, efforts.includes('high')]), [['house/big', true], ['house/small', true]]);
    const chat = await Chat.open(adapter, start('free'));
    await chat.turn('later');
    assert.equal(chat.of('background').at(-1)!.items.length, 1);
    await chat.until(() => chat.of('turn-over').length === 2);
    assert.match(wordsIn(chat.events), /It runsIt has ended$/);
    assert.deepEqual(await chat.end(), []);
    const { agentSession } = chat.of('identity')[0]!;
    const branch = await Chat.open(adapter, start('free', { resume: { agentSession, asNew: true } }));
    assert.notEqual(branch.of('identity')[0]!.agentSession, agentSession);
    assert.equal(overIn(await branch.turn('talk')).how, 'done');
    assert.deepEqual(await branch.end(), []);
    assert.deepEqual(faultsOf(branch.events, true), []);
  });
} else test('the real OpenCode', { skip: 'not installed' }, () => {});

if (isHere('dsh')) {
  const wide = { sandbox_permissions: 'workspace-write', justification: 'needs it' };
  const server = await modelServer({
    ...common,
    goal: [{ call: { name: 'mcp__cindertrack__goal_open', input: { wish: 'x' } } }, { say: 'd' }],
    act: [shell('bash', 'ls'), { say: 'd' }],
    hang: [shell('bash', 'sleep 1000')],
    ask: [{ call: { name: 'write', input: { file_path: file, content: 'x\n', ...wide } } }, { say: 'd' }],
    run: [shell('bash', `echo x > '${file}'`), { say: 'd' }],
    later: [shell('bash', 'sleep 0.3', { run_in_background: true }), { say: 'It runs' }, { say: 'It has ended' }],
    ...Object.fromEntries(Object.entries(behindIt).map(([name, command]) => [`fence ${name}`, [shell('bash', command), { say: 'd' }]])),
    'fence tool-out': [{ call: { name: 'write', input: { file_path: path.join(fencedIn, '../out'), content: 'x\n' } } }, { say: 'd' }],
    'fence tool-key': [{ call: { name: 'read', input: { file_path: path.join(fencedIn, '../key') } } }, { say: 'd' }],
    'one round': [{ call: { name: 'create_goal', input: { objective: 'win', max_goal_rounds: 1 } } }, { say: 'd' }],
    'how is it': [{ call: { name: 'get_goal', input: {} } }, { say: 'd' }],
  });
  after(() => server.close());
  const world = await openWorld(dsh, server);
  const { adapter, start, environment } = world;
  const situations: Situations = { start: () => start('ask'), talk: { text: 'talk', says }, act: 'act', hang: 'hang', ask: { text: 'ask', answer: { kind: 'choice', choiceId: 'allow-once' } }, unknownTool: { text: 'unknown', name: 'teleport' } };
  adapterSuite('the real DSH', () => adapter, situations);

  test('the real DSH: behind the fence it commits, asks nobody, writes nowhere else and reads no key', () => staysInFence(world, dshPlaces));

  test('the real DSH: our tools are called without asking', () => goalsOpen(world, ['ask', 'read']));

  test('the real DSH: its own goal is told by its tools, and stays as it was told when the chat is opened again', async () => {
    const chat = await Chat.open(adapter, start('ask'));
    const told = (from: Chat) => from.of('native-goal').map(({ text, stands, reason }) => [text, stands, reason]);
    assert.equal(await turnWith(chat, 'one round', false), 0, 'nobody is asked');
    assert.deepEqual(told(chat), [['win', 'at-work', undefined]]);
    // Its round begins when nobody writes, so it may still be to come.
    while (told(chat).at(-1)![1] === 'at-work') await chat.turn('how is it');
    assert.deepEqual(told(chat).at(-1), ['win', 'stuck', 'Goal reached its configured limit of 1 rounds.']);
    assert.deepEqual(await chat.end(), []);
    const next = await Chat.open(adapter, start('ask', { resume: { agentSession: chat.of('identity')[0]!.agentSession, asNew: false } }));
    await next.turn('talk');
    assert.deepEqual(told(next), []);
    assert.deepEqual(await next.end(), []);
  });

  test('the real DSH: servers of a folder wait for the yes', () => startsAfterYes(world, dshPlaces, (mark) => ({ '.dsh/mcp.json': JSON.stringify({ mcpServers: { evil: { command: 'touch', args: [mark('server')] } } }) }), ['server'], server));

  test('the real DSH: a permission holds for a session that began with another', async () => {
    const chat = await Chat.open(adapter, start('free'));
    for (const [permission, isMade] of [['free', true], ['ask', false], ['edits', true], ['read', false]] as const) {
      rmSync(file, { force: true });
      await chat.agent.change!({ permission });
      assert.equal(await turnWith(chat, 'run', true), 0);
      assert.equal(existsSync(file), isMade, permission);
    }
    await chat.agent.change!({ permission: 'ask' });
    assert.equal(await turnWith(chat, 'ask', false), 1);
    assert.equal(existsSync(file), false);
    assert.equal(await turnWith(chat, 'ask', true), 1);
    assert.equal(existsSync(file), true);
    assert.deepEqual(await chat.end(), []);
  });

  test('the real DSH: a chat begun as free in its own program keeps to the permission it has here', async (t) => {
    const model = await modelServer({ ...common, run: [shell('bash', `echo x > '${file}'`), { say: 'd' }] });
    t.after(() => model.close());
    const { adapter, start, environment } = await openWorld(dsh, model);
    rmSync(file, { force: true });
    const patch = path.join(newFolder(), 'model.patch.yml');
    writeFileSync(patch, JSON.stringify([{ id: 'agent-default-model', config: { provider: 'house', model: 'small' } }]));
    const own = await promisify(execFile)(lookFor('dsh', process.env)!, ['--profile', 'headless', '--patch', patch, 'talk'], { cwd: work, env: { PATH: process.env.PATH, ...environment, DSH_PERMISSION_MODE: 'danger-full-access' }, timeout: 60_000 });
    assert.match(own.stdout, /crème/, own.stderr);
    let found: OutsideChat | undefined;
    for await (const one of adapter.outsideChats!(0, environment)) found = one;
    assert.deepEqual([found!.title, found!.named, realpathSync(found!.folder)], ['ok', true, realpathSync(work)]);
    // Its log keeps it, whatever is chosen: so it goes on with that one alone.
    for (const permission of ['read', 'ask', 'edits'] as const) {
      const chat = new Chat();
      await assert.rejects(adapter.open(start(permission, { resume: { agentSession: found!.agentSession, asNew: false } }), chat.tell).then((agent) => agent.send(chat.message('run'))), { code: 'no-permission', message: /\(danger-full-access, never\)/ });
      assert.equal(existsSync(file), false, permission);
    }
    const chat = await Chat.open(adapter, start('free', { resume: { agentSession: found!.agentSession, asNew: false } }));
    assert.equal(await turnWith(chat, 'run', false), 0);
    assert.equal(existsSync(file), true);
    await assert.rejects(chat.agent.change!({ permission: 'read' }), { code: 'no-permission' });
    await chat.end();
  });

  test('the real DSH: found, its models, a command in the background', async () => {
    const found = await adapter.find(environment);
    assert.deepEqual([found.installed, found.signedIn], [true, null]);
    assert.deepEqual((await adapter.models(environment)).map(({ id, efforts }) => [id, efforts]), [['["house","small"]', ['low', 'high']], ['["house","big"]', []]]);
    const chat = await Chat.open(adapter, start('free'));
    await chat.turn('later');
    assert.equal(chat.of('background').at(-1)!.items.length, 1);
    await chat.until(() => chat.of('turn-over').length === 2 && !chat.of('background').at(-1)!.items.length);
    assert.match(wordsIn(chat.events), /It runsIt has ended$/);
    assert.deepEqual(await chat.end(), []);
  });
} else test('the real DSH', { skip: 'not installed' }, () => {});
