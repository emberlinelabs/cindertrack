import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Adapter, Found, ModelChoice } from '../../adapters/contract.ts';
import { adapterIds } from '../../adapters/index.ts';
import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import { AgentsSchema, signInCommand, type Agent, type Agents } from '../../protocol/services.ts';
import { createAgents } from '../agents.ts';
import { ownCardsIn } from '../cards/cards.ts';
import { endShells } from '../shells/tests/help.ts';
import { openHouse, until } from './house.ts';

const found: Found = { installed: true, version: '1', path: '/x', signedIn: true, account: 'me@example.com', toDo: null };
const model = (id: string, more: Partial<ModelChoice> = {}): ModelChoice => ({ id, label: id, efforts: ['low', 'high'], defaultEffort: 'low', fast: false, context: 1000, rank: 1, ...more });

function agent(id: string, more: Partial<Adapter> = {}): Adapter {
  const base = scriptedAdapter();
  return { ...base, id, label: id.toUpperCase(), find: async () => found, models: async () => [model('m1')], ...more };
}

/** A house with these agents, and what a person asks it for. */
/** Whether the person agreed to what the project brings along. */
const mayLoad = { now: true };
async function houseWith(t: TestContext, all: Adapter[], limitMs = 60_000) {
  const clock = { now: 1_000_000_000_000 };
  let own: Adapter = agent('own');
  const house = await openHouse({
    services: {
      limitMs, now: () => clock.now, letsLoad: () => mayLoad.now,
      adapters: {
        ids: () => all.map(({ id }) => id),
        of: async (id, named) => all.find((one) => one.id === id) ?? (named.some(({ name }) => id === `acp:${name}`) ? { ...own, id, label: named.find(({ name }) => id === `acp:${name}`)!.label ?? id } : assert.fail(`no ${id}`)),
      },
    },
  });
  t.after(() => house.close());
  const { token } = await house.pair();
  const send = (where: string, body?: unknown, method = 'POST') => house.ask(where, { method, token, body });
  const get = async (where = '/api/agents'): Promise<Agents> => AgentsSchema.parse((await house.ask(where, { token })).body);
  const one = async (id: string, where?: string) => (await get(where)).agents.find((it) => it.id === id)!;
  /** Asks again and again, as a page does that hears of each change. */
  async function when(id: string, holds: (it: Agent) => boolean): Promise<Agent> {
    for (;;) {
      const it = await one(id);
      if (holds(it)) return it;
    }
  }
  return { house, token, clock, send, get, one, when, setOwn: (next: Adapter) => void (own = next) };
}

test('each agent is asked by itself: a slow or broken one holds up nobody, and a late answer still counts', async (t) => {
  const late = Promise.withResolvers<Found>();
  const { when, get } = await houseWith(t, [
    agent('well'),
    agent('slow', { find: () => late.promise }),
    agent('broken', { find: async () => { throw new Error('It fell over'); } }),
    agent('halved', { models: async () => { throw new Error('No list today'); } }),
    agent('absent', { find: async () => ({ ...found, installed: false, version: null, signedIn: null, account: null, toDo: { command: 'npm install -g absent' } }), models: () => assert.fail('It is not there') }),
    agent('out', { find: async () => ({ ...found, signedIn: false, account: null, toDo: { command: 'out login' } }), models: async () => { throw new Error('Sign in first'); } }),
  ], 50);
  const first = (await get()).agents;
  assert.deepEqual([first.length, first[1]!.state], [6, 'looking'], 'the first answer waits for none');

  const well = await when('well', ({ state }) => state === 'known');
  assert.deepEqual([well.label, well.version, well.signedIn, well.account, well.models.map(({ id, rank, context }) => [id, rank, context])], ['WELL', '1', true, 'me@example.com', [['m1', 1, 1000]]]);
  await when('slow', ({ state }) => state === 'slow');
  assert.equal((await when('broken', ({ state }) => state === 'broken')).trouble, 'It fell over');
  const halved = await when('halved', ({ state }) => state === 'broken');
  assert.deepEqual([halved.installed, halved.trouble], [true, 'No list today']);
  assert.deepEqual((await when('absent', ({ state }) => state === 'known')).toDo, { command: 'npm install -g absent' });
  const out = await when('out', ({ state }) => state === 'known');
  assert.deepEqual([out.signedIn, out.trouble, out.toDo], [false, null, { command: 'out login' }]);

  late.resolve(found);
  assert.equal((await when('slow', ({ state }) => state === 'known')).installed, true);
});

test('the disk is full when an agent turns out to be slow: the core lives, and the agent can be asked again', async (t) => {
  const { house, one, when, send } = await houseWith(t, [agent('slow', { find: () => new Promise(() => {}) })], 50);
  const errors = t.mock.method(console, 'error', () => {});
  const full = t.mock.method(house.store.settings, 'set', () => { throw new Error('database or disk is full'); });
  await send('/api/agents/look-again', { id: 'slow' });
  await until(() => errors.mock.calls.some(({ arguments: [text] }) => /the agent slow could not be kept/.test(text)));
  full.mock.restore();
  assert.equal((await one('slow')).isAsked, undefined);
  await when('slow', ({ state }) => state === 'slow');
});

test('what an agent needs from its maker is fetched when somebody chooses it; without it all others work, and it says what is missing', async (t) => {
  let [isThere, isOnline] = [false, false];
  const come = Promise.withResolvers<void>();
  const library = {
    by: 'Maker', bytes: 1_700_000, isThere: () => isThere,
    async take() {
      if (!isOnline) throw new Error('maker 1.0 could not be fetched: no way out');
      await come.promise;
      isThere = true;
      return '/x';
    },
  };
  const { when, one, send } = await houseWith(t, [agent('needs', { library, models: async () => (isThere ? [model('m1')] : assert.fail('asked without it')) }), agent('other')]);
  const missing = await when('needs', ({ library }) => library !== undefined);
  assert.deepEqual([missing.state, missing.library, missing.models], ['known', { by: 'Maker', bytes: 1_700_000, state: 'missing', trouble: null }, []]);
  assert.equal((await when('other', ({ state }) => state === 'known')).library, undefined);

  await send('/api/agents/look-again', { id: 'needs' });
  assert.match((await when('needs', ({ library }) => library?.state === 'failed')).library!.trouble!, /no way out/);
  assert.equal((await one('other')).state, 'known');
  isOnline = true;
  await send('/api/agents/look-again', { id: 'needs' });
  await when('needs', ({ library }) => library?.state === 'fetching');
  come.resolve();
  assert.equal((await when('needs', ({ models }) => models.length > 0)).library, undefined);
});

test('looked at again by the person: that is told until it has answered, also when nothing is new, and nothing kept of its models is taken for new', async (t) => {
  let [answer, forgotten] = [Promise.resolve(found), 0];
  const { house, token, clock, when, one, send } = await houseWith(t, [agent('a', { find: () => answer, forgetModels: () => void forgotten++ })], 50);
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));
  await when('a', ({ models }) => models.length > 0);
  clock.now += 60 * 60_000;
  await when('a', ({ at }) => at === clock.now);
  assert.deepEqual([(await one('a')).isAsked, forgotten], [undefined, 0], 'by itself it is asked without a word');

  const wait = Promise.withResolvers<Found>();
  answer = wait.promise;
  await send('/api/agents/look-again', { id: 'a' });
  const meanwhile = await one('a');
  assert.deepEqual([meanwhile.isAsked, meanwhile.state, meanwhile.models.length, forgotten], [true, 'known', 1, 1], 'what is known stays');
  const slow = await when('a', ({ state }) => state === 'slow');
  assert.equal(slow.isAsked, undefined, 'one that does not answer can be asked again');
  wait.resolve(found);
  await when('a', ({ state }) => state === 'known');

  const heard = page.of('changed').length;
  await send('/api/agents/look-again', { id: 'a' });
  await until(() => page.of('changed').length > heard);
  assert.equal((await one('a')).isAsked, undefined);
  page.socket.close();
});

test('looked at again while it is being asked by itself: what was asked before the press does not count for it', async (t) => {
  const [before, after] = [Promise.withResolvers<Found>(), Promise.withResolvers<Found>()];
  const answers = [before.promise, after.promise];
  let forgotten = 0;
  const { when, one, send } = await houseWith(t, [agent('a', { find: () => answers.shift() ?? assert.fail('asked once too often'), forgetModels: () => void forgotten++ })]);
  assert.equal((await one('a')).state, 'looking');
  await send('/api/agents/look-again', { id: 'a' });
  await send('/api/agents/look-again', { id: 'a' });
  before.resolve({ ...found, version: 'old' });
  await until(() => forgotten > 0);
  assert.deepEqual([(await one('a')).isAsked, (await one('a')).version, forgotten], [true, null, 1], 'a second press waits for the first');
  after.resolve({ ...found, version: 'new' });
  assert.equal((await when('a', ({ isAsked }) => !isAsked)).version, 'new');
});

test('what was found is kept, also over a restart; it is asked again when it is old or a person says so, and windows hear of a change only', async (t) => {
  let asked = 0;
  let version = '1';
  const all = [agent('a', { find: async () => (asked++, { ...found, version }) })];
  const { house, token, clock, when, one, get, send } = await houseWith(t, all);
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));
  await when('a', ({ state }) => state === 'known');
  await until(() => page.of('changed').some(({ topics }) => topics.includes('agents')));
  await get();
  assert.equal(asked, 1);

  const heard = page.of('changed').length;
  // To ask starts its program: a page that is opened does not, within the hour.
  clock.now += 59 * 60_000;
  await get();
  assert.equal(asked, 1);
  clock.now += 60_000;
  await when('a', ({ at }) => at === clock.now);
  assert.equal(asked, 2);
  assert.equal(page.of('changed').length, heard, 'the same answer is no news');
  version = '2';
  await send('/api/agents/look-again', { id: 'a' });
  await when('a', (it) => it.version === '2');
  await until(() => page.of('changed').length > heard);
  assert.equal((await send('/api/agents/look-again', { id: 'none' })).status, 404);
  page.socket.close();

  const next = createAgents({ store: house.store, cards: ownCardsIn(house.folder), environment: () => ({}), now: () => clock.now, news() {}, adapters: { ids: () => ['a'], of: async () => agent('a', { find: () => assert.fail('It is fresh') }) } });
  const { body } = await next.routes[0]!.run({ query: new URLSearchParams() } as never, null as never);
  assert.equal((body as Agents).agents[0]!.version, '2');
  next.close();
  // Another build may read more out of the same answers.
  let isAskedAnew = false;
  const later = createAgents({ store: house.store, cards: ownCardsIn(house.folder), environment: () => ({}), now: () => clock.now, news() {}, build: 'later', adapters: { ids: () => ['a'], of: async () => agent('a', { find: async () => ((isAskedAnew = true), found) }) } });
  await later.routes[0]!.run({ query: new URLSearchParams() } as never, null as never);
  await until(() => isAskedAnew);
  later.close();
  assert.equal((await one('a')).version, '2');
});

test('a new chat begins with what was chosen for the project, else for all, else the agent\'s own; what one chat uses stays with it', async (t) => {
  const few = agent('b', { find: async () => ({ ...found, signedIn: false }) });
  few.abilities = { ...few.abilities, permissions: ['free', 'ask'] };
  const { house, get, one, when, send } = await houseWith(t, [few, agent('a', { models: async () => [model('m1'), model('m2', { efforts: ['max'] })] })]);
  const start = async (id: string, where?: string) => (await one(id, where)).start;
  await when('a', ({ state }) => state === 'known');
  assert.deepEqual(await start('a'), { model: null, effort: null, permission: 'ask', fast: false });
  assert.equal((await get()).first, 'a', 'the one that is signed in');

  house.store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
  const options = { model: 'm1', effort: 'high', permission: 'edits' as const, fast: true };
  house.addChat('last', { adapter: 'a', options, changedAt: 5 });
  house.addChat('helper', { adapter: 'b', parentChatId: 'last', changedAt: 9 });
  const own = { model: null, effort: null, permission: 'ask', fast: false };
  assert.deepEqual([await start('a'), await start('a', '/api/agents?project=p'), (await get()).first], [own, own, 'a'], 'a helper was not begun by the person');
  house.addChat('in q', { adapter: 'b', projectId: 'q', changedAt: 1 });
  assert.deepEqual([(await get('/api/agents?project=q')).first, (await get()).first], ['b', 'a']);

  assert.equal((await send('/api/agents/a/start', { model: 'm2', effort: 'max', permission: 'read' })).status, 200);
  assert.deepEqual(await start('a'), { model: 'm2', effort: 'max', permission: 'read', fast: false });
  const { body } = await send('/api/agents/a/start', { project: 'p', permission: 'free' });
  const mine = body.agents.find((it: Agent) => it.id === 'a');
  assert.deepEqual([mine.start.permission, mine.start.model, mine.chosen], ['free', 'm2', { all: { model: 'm2', effort: 'max', permission: 'read' }, project: { permission: 'free' } }]);
  assert.equal((await start('a')).permission, 'read');
  await send('/api/agents/a/start', { project: 'p', permission: null });
  assert.equal((await start('a', '/api/agents?project=p')).permission, 'read', 'given back');

  const { body: asked } = await send('/api/agents/a/start', { as: 'careful' });
  const its = asked.agents.find((it: Agent) => it.id === 'a');
  assert.deepEqual([its.chosen.all.as, its.start.as], ['careful', its.abilities.beginsAs ? 'careful' : undefined], 'a profile only for an agent that begins as one');
  await send('/api/agents/a/start', { as: null });

  await send('/api/agents/a/start', { model: 'gone', effort: 'low' });
  assert.deepEqual(await start('a'), { model: null, effort: null, permission: 'read', fast: false }, 'a model that is no more is not asked for');
  for (const [where, wish, status] of [['b', { permission: 'plan' }, 400], ['none', {}, 404], ['a', { project: 'none' }, 404], ['a', { permission: 'all' }, 400]] as const) {
    assert.equal((await send(`/api/agents/${where}/start`, wish)).status, status, `${where} ${JSON.stringify(wish)}`);
  }
});

test('a new chat of a person begins as the last one they began here: agent, model and effort, not the permission; what was chosen in the settings stands before that', async (t) => {
  const more = { models: async () => [model('m1'), model('m2', { efforts: ['max'] })] };
  const { house, token, get, one, when, send } = await houseWith(t, [agent('a', more), agent('b', more)]);
  await when('a', ({ state }) => state === 'known');
  await when('b', ({ state }) => state === 'known');
  house.store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
  const start = async (id: string, where = '/api/agents?project=p') => {
    const { start, last } = await one(id, where);
    return { ...start, ...last };
  };
  const plain = { model: null, effort: null, permission: 'ask', fast: false };
  const { agents } = house.services;
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));
  const heard = () => page.of('changed').filter(({ topics }) => topics.includes('agents')).length;

  const before = heard();
  agents.noteBegun('p', 'c1', { adapter: 'b', options: { model: 'm2', effort: 'max', permission: 'free', fast: true } });
  assert.deepEqual([await start('b'), (await get('/api/agents?project=p')).first], [{ ...plain, model: 'm2', effort: 'max' }, 'b']);
  assert.deepEqual([await start('a'), await start('b', '/api/agents?project=q'), await start('b', '/api/agents')], [plain, plain, plain], 'each agent and each project by itself');
  await until(() => heard() === before + 1);
  assert.deepEqual([(await one('b', '/api/agents?project=p')).start, (await agents.startFor('b', 'p')).options], [plain, plain], 'what no person begins goes by the settings alone');

  // Changed in that chat it counts too, in an older one it does not.
  agents.noteBegun('p', 'c2', { adapter: 'a', options: { model: 'm1', effort: 'high', permission: 'ask', fast: false } });
  agents.noteChanged('p', 'c1', { adapter: 'b', options: { model: 'm1', effort: null, permission: 'ask', fast: false } });
  assert.deepEqual([(await start('b')).model, (await start('a')).effort], ['m2', 'high']);
  agents.noteChanged('p', 'c2', { adapter: 'a', options: { model: 'm2', effort: null, permission: 'ask', fast: false } });
  assert.deepEqual(await start('a'), { ...plain, model: 'm2' });

  await send('/api/agents/a/start', { model: 'm1' });
  assert.deepEqual(await start('a'), { ...plain, model: 'm1' }, 'the settings say it');
  await send('/api/agents/a/start', { model: null, effort: 'high' });
  assert.deepEqual(await start('a'), { ...plain, model: 'm2', effort: null }, 'an effort this model does not have is not asked of it');
  agents.noteBegun('p', 'c3', { adapter: 'a', options: { model: 'gone', effort: 'low', permission: 'ask', fast: false } });
  assert.equal((await start('a')).model, null, 'nor a model that is no more');
  page.socket.close();
});

test("an agent of one's own is kept only when it answered", async (t) => {
  const { house, get, send, setOwn } = await houseWith(t, [], 50);
  const wish = { name: 'mine', label: 'Mine', command: 'mine --acp' };
  setOwn(agent('own', { models: async () => { throw new Error('exit 127'); } }));
  const refused = await send('/api/agents/own', wish);
  assert.deepEqual([refused.status, refused.body.error.code], [400, 'no-answer']);
  assert.match(refused.body.error.text, /exit 127/);
  setOwn(agent('own', { models: () => new Promise(() => {}) }));
  assert.match((await send('/api/agents/own', wish)).body.error.text, /in time/);
  assert.deepEqual([(await get()).agents, house.services.agents.ownOf('acp:mine')], [[], undefined]);

  setOwn(agent('own'));
  const { body } = await send('/api/agents/own', wish);
  assert.deepEqual([body.agent.id, body.agent.label, body.agent.own], ['acp:mine', 'Mine', { name: 'mine', command: 'mine --acp' }]);
  assert.deepEqual(house.services.agents.ownOf('acp:mine'), wish);
  assert.equal((await send('/api/agents/own', wish)).status, 409);
  assert.equal((await send('/api/agents/own', { ...wish, name: 'No good' })).status, 400);
  assert.equal((await send('/api/agents/own/mine', undefined, 'DELETE')).status, 200);
  assert.deepEqual((await get()).agents, []);
  assert.equal((await send('/api/agents/own/mine', undefined, 'DELETE')).status, 404);
});

test('who opens the choice of agents sees one that came, went or was replaced, and nobody is started who is as before', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-agents-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'program');
  writeFileSync(file, 'one');
  const asked = { a: 0, away: 0, out: 0 };
  let signedIn = false;
  const all = [
    agent('a', { find: async () => (asked.a++, existsSync(file) ? { ...found, path: file, version: readFileSync(file, 'utf8') } : { ...found, installed: false, path: null }) }),
    agent('away', { find: async () => (asked.away++, { ...found, installed: false, path: null }) }),
    agent('out', { find: async () => (asked.out++, { ...found, signedIn }) }),
  ];
  const { clock, when, get, send } = await houseWith(t, all);
  await when('a', ({ state }) => state === 'known');
  await when('out', ({ state }) => state === 'known');
  await when('away', ({ state }) => state === 'known');
  const glance = async () => assert.equal((await send('/api/agents/glance', undefined)).status, 200);
  await glance();
  await get();
  // To look for one that is not there starts nothing.
  assert.deepEqual([asked.a, asked.out], [1, 1]);
  writeFileSync(file, 'another');
  signedIn = true;
  clock.now += 60_000;
  await get();
  assert.deepEqual([asked.a, asked.out], [1, 1]);
  await glance();
  await when('a', ({ version }) => version === 'another');
  await when('out', (it) => it.signedIn === true);
  rmSync(file);
  await glance();
  await when('a', ({ installed }) => !installed);
  assert.deepEqual([asked.a, asked.out], [3, 2]);
});

test('an untried agent is not started before the person asks for it, and no chat begins with it by itself', async (t) => {
  const asked: (boolean | undefined)[] = [];
  const { get, send, when } = await houseWith(t, [agent('new', { untried: true, note: 'It is loud.', find: async (_, isBrief) => (asked.push(isBrief), found), models: async () => (asked.push(undefined), [model('m1')]) })]);
  const first = await when('new', ({ state }) => state === 'known');
  assert.deepEqual([first.isMet, first.models, (await get()).first, asked], [false, [], null, [true]]);
  assert.deepEqual(first.notices!.map(({ code }) => code), ['untried', 'note']);
  await send('/api/agents/look-again', { id: 'new' });
  const met = await when('new', ({ models }) => models.length > 0);
  assert.deepEqual([met.isMet, (await get()).first, asked], [true, 'new', [true, false, undefined]]);
});

test('looking for a new one again does not start it', async (t) => {
  let isThere = false;
  const { send, when } = await houseWith(t, [agent('new', { untried: true, find: async (_, isBrief) => ({ ...found, installed: isThere, signedIn: isBrief ? null : true }) })]);
  await when('new', ({ state }) => state === 'known');
  isThere = true;
  await send('/api/agents/look-again', { id: 'new' });
  assert.deepEqual(await when('new', ({ installed }) => installed).then(({ isMet, signedIn }) => [isMet, signedIn]), [false, null]);
});

test('commands are asked for in the folder of the project, and kept', async (t) => {
  const asked: string[] = [];
  const { house, token } = await houseWith(t, [
    agent('a', { commands: async (_, folder) => (asked.push(folder), [{ name: 'fix', note: 'Fixes it', hint: '[file]' }]) }),
    agent('b'),
    agent('c', { commands: async () => { throw new Error('no'); } }),
  ]);
  const get = (where: string) => house.ask(`/api/agents/${where}`, { token });
  for (let n = 0; n < 2; n++) assert.deepEqual((await get('a/commands?project=p')).body, { commands: [{ name: 'fix', note: 'Fixes it', hint: '[file]' }] });
  mayLoad.now = false;
  await get('a/commands?project=p');
  mayLoad.now = true;
  assert.deepEqual(asked.splice(1), [homedir()], 'nothing of a folder that was not agreed to is started for a list');
  assert.deepEqual(asked, [house.folder]);
  assert.deepEqual((await get('b/commands')).body, { commands: [] });
  assert.equal((await get('c/commands')).status, 502);
  assert.equal((await get('a/commands?project=none')).status, 404);
  assert.equal((await get('none/commands')).status, 404);
});

test('the agents that come with the app: the scripted one only for tests', () => {
  const before = process.env.CINDERTRACK_TEST_ADAPTERS;
  delete process.env.CINDERTRACK_TEST_ADAPTERS;
  assert.ok(adapterIds().length >= 8 && !adapterIds().includes('scripted'));
  process.env.CINDERTRACK_TEST_ADAPTERS = '1';
  assert.ok(adapterIds().includes('scripted'));
  if (before === undefined) delete process.env.CINDERTRACK_TEST_ADAPTERS;
  else process.env.CINDERTRACK_TEST_ADAPTERS = before;
});

test('an agent is signed in by its own command in a terminal, whatever the page says beside its name', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'sign-in-'));
  const file = path.join(folder, 'signed-in');
  const out = (toDo: Found['toDo'], signedIn: boolean | null = false): Partial<Adapter> => ({ find: async () => ({ ...found, signedIn, account: null, toDo }) });
  const { house, send, when } = await houseWith(t, [
    agent('out', { find: async () => (existsSync(file) ? found : { ...found, signedIn: false, toDo: { command: `echo yes > '${file}'` } }) }),
    agent('gap', out({ command: 'gap login <provider>' })),
    agent('old', out({ command: 'old update' }, null)),
  ]);
  for (const id of ['out', 'gap', 'old']) await when(id, ({ state }) => state === 'known');
  try {
    const { status, body } = await send('/api/agents/out/sign-in', { line: 'echo no', projectId: 'p' });
    assert.deepEqual([status, body.projectId, body.name], [200, null, 'OUT']);
    await until(() => existsSync(file));
    assert.equal(readFileSync(file, 'utf8'), 'yes\n');
    await send('/api/agents/look-again', { id: 'out' });
    await when('out', ({ signedIn }) => signedIn === true);
    for (const id of ['out', 'gap', 'old']) assert.equal((await send(`/api/agents/${id}/sign-in`)).body.error.code, 'cannot');
    assert.equal((await house.ask('/api/agents/out/sign-in', { method: 'POST' })).status, 401);
  } finally {
    endShells(house.folder);
    rmSync(folder, { recursive: true });
  }
});

test('an agent is signed out by its own command in a terminal, and only one that is in and has such a command', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'sign-out-'));
  const file = path.join(folder, 'signed-in');
  writeFileSync(file, '');
  const its = (signOut: string | false, more: Partial<Found> = {}): Partial<Adapter> => ({ abilities: { ...scriptedAdapter().abilities, signOut }, find: async () => ({ ...found, ...more }) });
  const { house, send, when } = await houseWith(t, [
    agent('in', { ...its(`rm '${file}'`), find: async () => ({ ...found, signedIn: existsSync(file) }) }),
    agent('none', its(false)),
    agent('gap', its('gap logout <provider>')),
    agent('free', its('free logout', { signedIn: null, isFree: true })),
    agent('away', its('away logout', { installed: false, signedIn: null })),
  ]);
  for (const id of ['in', 'none', 'gap', 'free', 'away']) await when(id, ({ state }) => state === 'known');
  try {
    assert.equal((await house.ask('/api/agents/in/sign-out', { method: 'POST' })).status, 401);
    for (const id of ['none', 'gap', 'free', 'away']) assert.equal((await send(`/api/agents/${id}/sign-out`)).body.error.code, 'cannot', id);
    assert.equal((await send('/api/agents/in/sign-out', { line: 'echo no' })).status, 200);
    await until(() => !existsSync(file));
    await send('/api/agents/look-again', { id: 'in' });
    await when('in', ({ signedIn }) => signedIn === false);
    assert.equal((await send('/api/agents/in/sign-out')).body.error.code, 'cannot');
  } finally {
    endShells(house.folder);
    rmSync(folder, { recursive: true });
  }
});

test('one that does not say whether it is signed in can be signed in too; whoever sits at another computer gets the command that needs no browser here', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'sign-in-'));
  const says = (word: string) => `echo ${word} >> '${path.join(folder, 'said')}'`;
  const said = () => (existsSync(path.join(folder, 'said')) ? readFileSync(path.join(folder, 'said'), 'utf8').trim().split('\n') : []);
  const mute = async () => ({ ...found, signedIn: null, account: null });
  const { house, send, when, one } = await houseWith(t, [
    agent('mute', { find: mute, signIn: says('mute-here'), signInAway: says('mute-away') }),
    agent('out', { find: async () => ({ ...found, signedIn: false, toDo: { command: says('out-here') } }), signIn: says('no'), signInAway: says('out-away') }),
    agent('same', { find: mute, signIn: says('same') }),
    agent('gap', { find: mute, signIn: 'gap login <provider>' }),
    agent('key', { find: mute, signIn: 'export KEY=…' }),
    agent('none', { find: mute }),
    agent('in', { signIn: says('no') }),
  ]);
  for (const id of ['mute', 'out', 'same', 'gap', 'key', 'none', 'in']) await when(id, ({ state }) => state === 'known');
  try {
    for (const [id, body, word] of [['mute', {}, 'mute-here'], ['mute', { away: true }, 'mute-away'], ['out', {}, 'out-here'], ['out', { away: true }, 'out-away'], ['same', { away: true }, 'same']] as const) {
      assert.equal((await send(`/api/agents/${id}/sign-in`, body)).status, 200, id);
      await until(() => said().at(-1) === word);
    }
    for (const id of ['gap', 'key', 'none', 'in']) assert.equal((await send(`/api/agents/${id}/sign-in`, {})).body.error.code, 'cannot', id);
    assert.deepEqual(await Promise.all(['mute', 'out', 'gap', 'key', 'none', 'in'].map(async (id) => signInCommand(await one(id)) !== null)), [true, true, false, false, false, false]);
  } finally {
    endShells(house.folder);
    rmSync(folder, { recursive: true });
  }
});

test('an agent says whether its page has rules of its own files and work at its maker, so that nobody is led there for nothing', async (t) => {
  const side = { instructions: [], skills: [], servers: [] };
  const places = (id: string, more: object): Partial<Adapter> => ({ places: { id, label: id, person: () => ({ ...side, ...more }), project: () => side } as unknown as NonNullable<Adapter['places']> });
  const { get } = await houseWith(t, [agent('rules', places('rules', { rules: [{}] })), agent('cloud', places('cloud', { cloud: {} })), agent('bare', places('bare', {})), agent('none')]);
  assert.deepEqual((await get()).agents.map(({ id, hasRules, hasCloud }) => [id, hasRules, hasCloud]), [['rules', true, undefined], ['cloud', undefined, true], ['bare', undefined, undefined], ['none', undefined, undefined]]);
});

test('an agent is put on this computer by the command of its maker, and only by the one the person saw', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'install-'));
  const file = path.join(folder, 'installed');
  const command = `echo yes > '${file}'`;
  const away: Found = { ...found, installed: false, version: null, path: null, signedIn: null, account: null };
  const { house, send, when } = await houseWith(t, [
    agent('new', { find: async () => (existsSync(file) ? found : { ...away, toDo: { command } }) }),
    agent('page', { find: async () => ({ ...away, toDo: { address: 'https://x.example' } }) }),
    agent('here'),
  ]);
  for (const id of ['new', 'page', 'here']) await when(id, ({ state }) => state === 'known');
  try {
    assert.equal((await send('/api/agents/new/install', { command: 'echo no' })).body.error.code, 'changed');
    assert.equal((await send('/api/agents/new/install', { command })).status, 200);
    await until(() => existsSync(file));
    await send('/api/agents/look-again', { id: 'new' });
    await when('new', ({ installed }) => installed);
    for (const id of ['new', 'page', 'here']) assert.equal((await send(`/api/agents/${id}/install`, { command })).body.error.code, 'cannot', id);
  } finally {
    endShells(house.folder);
    rmSync(folder, { recursive: true });
  }
});

test('presets: made, changed and deleted by the person; one whose agent, model, effort or permission is gone says which', async (t) => {
  const { house, get, when, send } = await houseWith(t, [agent('a', { models: async () => [model('m1'), model('m2', { efforts: ['max'] })] }), agent('away', { find: async () => ({ ...found, installed: false }) })]);
  await when('a', ({ state }) => state === 'known');
  await when('away', ({ state }) => state === 'known');
  assert.deepEqual((await get()).presets, []);
  const wish = { name: ' Reader ', note: 'Looks closely', adapter: 'a', model: 'm2', effort: 'max', permission: 'read' };
  const { body } = await send('/api/agents/presets', wish);
  const [{ id, ...made }] = AgentsSchema.parse(body).presets as [Agents['presets'][number]];
  assert.deepEqual(made, { ...wish, name: 'Reader', slug: 'reader' });
  assert.equal((await send('/api/agents/presets', { ...wish, name: 'reader' })).status, 409, 'a helper is called by it');
  for (const wrong of [{ ...wish, name: ' ' }, { ...wish, name: 'x', permission: 'all' }, { name: 'x' }]) assert.equal((await send('/api/agents/presets', wrong)).status, 400);
  assert.equal((await send(`/api/agents/presets/${id}`, { ...wish, note: '' })).body.presets[0].note, '');

  for (const [name, part, gone] of [['1', { adapter: 'away' }, 'agent'], ['2', { adapter: 'none' }, 'agent'], ['3', { model: 'm9' }, 'model'], ['4', { effort: 'low' }, 'effort'], ['5', { model: null, effort: null }, undefined]] as const) await send('/api/agents/presets', { ...wish, name, ...part }).then(({ body: now }) => assert.equal(now.presets.find((one: { name: string }) => one.name === name).gone, gone, name));
  assert.deepEqual((await get()).presets.map(({ name }) => name), ['1', '2', '3', '4', '5', 'Reader']);
  assert.equal((await send(`/api/agents/presets/${id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await send(`/api/agents/presets/${id}`, undefined, 'DELETE')).status, 404);
  assert.equal(house.services.agents.presets().length, 5);

  const its = { adapter: 'a', model: 'm1', effort: null, permission: 'read' };
  const others = [its, its, its, its];
  const several = await send('/api/agents/presets', { ...wish, name: 'Five', others });
  assert.deepEqual(several.body.presets.find((one: { name: string }) => one.name === 'Five').others, others);
  assert.equal((await send('/api/agents/presets', { ...wish, name: 'Six', others: [...others, its] })).status, 400, 'five at most');
  const broken = await send('/api/agents/presets', { ...wish, name: 'Broken', others: [its, { ...its, model: 'm9' }] });
  assert.equal(broken.body.presets.find((one: { name: string }) => one.name === 'Broken').gone, 'model', 'one that is gone holds up all');
});

test('models: one of the person\'s own by its id, some hidden, some first; what the agent tells of stays true', async (t) => {
  const { send, when, one } = await houseWith(t, [agent('a', { models: async () => [model('m1', { rank: 1 }), model('m2', { rank: 3, efforts: ['high'] })] })]);
  await when('a', ({ models }) => models.length > 0);
  const { body } = await send('/api/agents/a/models', { own: ['mine', 'm1', ' mine '], hidden: ['m2'], first: ['mine'] });
  assert.deepEqual(body.agents[0].models.map(({ id, own, hidden, first, efforts, rank }: Agent['models'][number]) => [id, own, hidden, first, efforts, rank]), [
    ['m1', undefined, undefined, undefined, ['low', 'high'], 1], ['m2', undefined, true, undefined, ['high'], 3], ['mine', true, undefined, true, ['high'], 4],
  ]);
  // A chat can begin with it, and the settings keep it.
  assert.equal((await send('/api/agents/a/start', { model: 'mine', effort: 'high' })).body.agents[0].start.model, 'mine');
  await send('/api/agents/a/models', { own: [] });
  const now = await one('a');
  assert.deepEqual([now.models.map(({ id }) => id), now.models[1]!.hidden, now.start.model], [['m1', 'm2'], true, null]);
  assert.equal((await send('/api/agents/none/models', { own: ['x'] })).status, 404);
  assert.equal((await send('/api/agents/a/models', { own: [''] })).status, 400);
});
