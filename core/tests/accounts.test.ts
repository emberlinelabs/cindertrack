import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Adapter, Found } from '../../adapters/contract.ts';
import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import { ownAccount, payerOf } from '../../protocol/accounts.ts';
import { AgentsSchema, PlanSchema, type Agent } from '../../protocol/services.ts';
import { accountsOn } from '../accounts.ts';
import { createAgents } from '../agents.ts';
import { ownCardsIn } from '../cards/cards.ts';
import { picturesOn } from '../chats/pictures.ts';
import { closedIn } from '../closed.ts';
import { environmentsOn } from '../environment.ts';
import type { Asked, Route } from '../http.ts';
import { createPlan } from '../plan.ts';
import { openStore, type Store } from '../store/open.ts';

const skip = process.platform === 'win32' && 'an agent has one account there';
const options = { model: null, effort: null, permission: 'ask', fast: false } as const;

/** Antigravity and Pi in the home folder of nobody real. What an agent says of its sign-in stands there in a file. */
function worldOf(t: TestContext, before?: { home: string; store: Store }) {
  const home = before?.home ?? realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-accounts-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const data = path.join(home, '.cindertrack');
  mkdirSync(data, { recursive: true });
  const signIn = (at: string, who: string) => { mkdirSync(path.join(at, '.gemini'), { recursive: true }); writeFileSync(path.join(at, '.gemini/who'), who); };
  const whoIn = ({ HOME }: NodeJS.ProcessEnv) => { const file = path.join(HOME!, '.gemini/who'); return existsSync(file) ? readFileSync(file, 'utf8') : null; };
  signIn(home, 'robin@quay.example');

  const asked: string[] = [];
  const agent = (id: string): Adapter => ({
    ...scriptedAdapter(), id, label: id, signIn: `${id} login`, models: async (given) => { const who = whoIn(given); if (!who) throw new Error('not signed in'); return [{ ...(await scriptedAdapter().models({}))[0]!, id: `of ${who}` }]; },
    async find(given): Promise<Found> { const account = whoIn(given); return { installed: true, version: '1', path: '/x', signedIn: account !== null, account, toDo: null }; },
    async leaveAccount({ HOME }) { ended.push(`signed out, ${existsSync(HOME!) ? 'folder there' : 'folder gone'}`); throw new Error('it does not answer'); },
    async readLimits(given) { const who = whoIn(given)!; asked.push(who); return { limits: [{ id: '7d', share: who.startsWith('robin') ? 0.6 : 0.1, resetsAt: null, blocked: false }] }; },
  });
  const all = [agent('antigravity'), agent('pi')];

  const store = before?.store ?? openStore('');
  if (!before) store.projects.add({ id: 'p', name: 'P', path: home, missing: false });
  const ended: string[] = [];
  const stuck = new Set<string>();
  const news = () => {};
  const accounts = accountsOn({ store, home: data, news, endRunner: async (id) => { ended.push(id); if (stuck.has(id)) throw new Error('it does not end'); }, signOutOf: (agent, account) => agents.leaveAccount(agent, account), lookAgain: () => {} });
  const { of: environment } = environmentsOn(store, () => ({ HOME: home }), undefined, undefined, accounts.environmentOf);
  const agents = createAgents({ store, cards: ownCardsIn(data), environment, accounts, now: Date.now, news, adapters: { ids: () => all.map(({ id }) => id), of: async (id) => all.find((one) => one.id === id)! } });
  const plan = createPlan({ store, agents, accounts, environment, now: Date.now, news });
  t.after(() => { agents.close(); plan.close(); });

  const routes: Route[] = [...agents.routes, ...accounts.routes, ...plan.routes];
  async function ask(method: string, where: string, params: Record<string, string> = {}, body?: unknown, query = ''): Promise<any> {
    const route = routes.find((one) => one.method === method && one.path === where)!;
    return ((await route.run({ params, body, query: new URLSearchParams(query) } as unknown as Asked as never, null as never)) as { body?: unknown }).body;
  }
  const one = async (id = 'antigravity', query = ''): Promise<Agent> => AgentsSchema.parse(await ask('GET', '/api/agents', {}, undefined, query)).agents.find((its) => its.id === id)!;
  return {
    home, data, store, accounts, agents, environment, ask, one, signIn, asked, ended, stuck,
    plan: async () => PlanSchema.parse(await ask('GET', '/api/plan')).agents,
    add: async (name: string): Promise<string> => (await ask('POST', '/api/agents/:id/accounts', { id: 'antigravity' }, { name })).id,
    folderOf: (id: string) => path.join(data, 'accounts/antigravity', id),
    start: (account: string | null, project?: string) => ask('POST', '/api/agents/:id/start', { id: 'antigravity' }, { account, project }),
    remove: (id: string) => ask('DELETE', '/api/agents/:id/accounts/:account', { id: 'antigravity', account: id }),
    lookedAt: async () => { await ask('POST', '/api/agents/look-again', {}, { id: 'antigravity' }); },
  };
}
/** Asks as a page does that hears of each change. */
async function when<T>(ask: () => Promise<T>, holds: (now: T) => boolean): Promise<T> {
  for (;;) { const now = await ask(); if (holds(now)) return now; }
}

test('with one account there is nothing to choose, and an agent that can have only one says nothing of them', { skip }, async (t) => {
  const w = worldOf(t);
  const its = await when(w.one, ({ state }) => state === 'known');
  assert.deepEqual(its.accounts, [{ id: ownAccount, name: null, signedIn: true, account: 'robin@quay.example' }]);
  assert.ok(!('account' in its.start));
  assert.deepEqual(w.accounts.settled('antigravity', 'p', options), options);
  assert.equal((await w.one('pi')).accounts, undefined);
  await assert.rejects(w.ask('POST', '/api/agents/:id/accounts', { id: 'pi' }, { name: 'Work' }), { status: 404 });
});

test('each account has a sign-in and a plan of its own, and they are never added up', { skip }, async (t) => {
  const w = worldOf(t);
  await when(w.one, ({ state }) => state === 'known');
  const work = await w.add('Work');
  await w.lookedAt();
  assert.equal((await when(w.one, ({ accounts }) => accounts![1]!.signedIn !== null)).accounts![1]!.signedIn, false, 'it is there before anybody has signed in');

  const { command, label } = await w.agents.signInOf('antigravity', false, work);
  assert.deepEqual([label, command], ['Work', `env HOME='${w.folderOf(work)}' AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1' antigravity login`]);
  w.signIn(w.folderOf(work), 'mai@harbour.example');
  await w.lookedAt();
  assert.deepEqual((await when(w.one, ({ accounts }) => accounts![1]!.signedIn === true)).accounts!.map(({ name, account }) => [name, account]), [[null, 'robin@quay.example'], ['Work', 'mai@harbour.example']]);

  const [its] = await when(w.plan, (all) => all[0]?.accounts?.[0]!.meters.length === 1 && all[0].meters.length === 1);
  assert.deepEqual([its!.meters[0]!.share, its!.accounts!.map(({ id, name, meters }) => [id, name, meters[0]!.share])], [0.6, [[work, 'Work', 0.1]]]);
  assert.deepEqual(w.asked.toSorted(), ['mai@harbour.example', 'robin@quay.example', 'robin@quay.example'], 'Pi has the one of the person');
  // What an agent said of itself is kept, so it is not due yet; the others are asked all the same by the first page after a start.
  const next = worldOf(t, w);
  assert.equal((await next.one()).accounts![1]!.signedIn, null);
  await when(next.one, ({ accounts }) => accounts![1]!.signedIn === true);

  w.store.chats.add({ id: 'c', projectId: 'p', title: 'C', adapter: 'antigravity', options: { ...options, account: work }, folder: w.home, createdAt: 1 });
  w.store.chats.change('c', { goesOnAt: Date.now() + 60_000 });
  const [held] = await w.plan();
  assert.deepEqual([held!.held.length, held!.accounts![0]!.held.map(({ chatId }) => chatId)], [0, ['c']], 'only its own chats wait for it');
});

test('with the first account signed out the others go on: their models are known, and what is said is of the one it is about', { skip }, async (t) => {
  const w = worldOf(t);
  const [work, club] = [await w.add('Work'), await w.add('Club')];
  w.signIn(w.folderOf(work), 'mai@harbour.example');
  w.signIn(w.folderOf(club), 'kim@harbour.example');
  await w.lookedAt();
  await when(w.plan, (all) => all[0]?.accounts?.every(({ meters }) => meters.length === 1) === true);
  for (const at of [w.home, w.folderOf(club)]) rmSync(path.join(at, '.gemini/who'));
  await w.lookedAt();
  const its = await when(w.one, ({ accounts, state, models }) => state === 'known' && accounts![2]!.signedIn === false && models[0]?.id.includes('mai') === true);
  assert.deepEqual([its.signedIn, its.account, its.toDo, its.accounts!.map(({ signedIn }) => signedIn)], [true, 'mai@harbour.example', null, [false, true, false]]);
  const [plan] = await w.plan();
  assert.deepEqual([plan!.meters, plan!.accounts!.map(({ name, meters }) => [name, meters.length])], [[], [['Work', 1], ['Club', 0]]], 'what is signed out has no plan');
  assert.equal((await w.agents.signInOf('antigravity', false, ownAccount)).command, 'antigravity login');

  rmSync(path.join(w.folderOf(work), '.gemini/who'));
  await w.lookedAt();
  assert.equal((await when(w.one, ({ accounts }) => accounts![1]!.signedIn === false)).signedIn, false);
});

test('a picture the agent made in the home of the account of its chat can be shown, and no other thing there', { skip }, async (t) => {
  const w = worldOf(t);
  const [work, club] = [await w.add('Work'), await w.add('Club')];
  w.store.chats.add({ id: 'c', projectId: 'p', title: 'C', adapter: 'antigravity', options: { ...options, account: work }, folder: w.home, createdAt: 1 });
  const put = (account: string, name: string) => { const file = path.join(w.folderOf(account), '.gemini/antigravity-cli', name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, '\x89PNG\r\n\x1a\none', 'latin1'); return file; };
  const { keep } = picturesOn({ store: w.store, files: { folderOf: () => w.home }, home: w.data, grounds: { has: () => true, temporary: [] }, accountPlace: w.accounts.placeOf });
  assert.deepEqual([put(work, 'brain/s/a.png'), put(work, 'token.png'), put(club, 'brain/s/a.png')].map((file) => keep('c', file) !== null), [true, false, false]);
});

test('the person chooses for all, for a project and for one chat, and what is gone is not taken', { skip }, async (t) => {
  const w = worldOf(t);
  await when(w.one, ({ state }) => state === 'known');
  const [work, club] = [await w.add('Work'), await w.add('Club')];
  const takes = (account?: string) => w.accounts.settled('antigravity', 'p', { ...options, ...(account && { account }) }).account;
  assert.equal(takes(), ownAccount);
  await w.start(work);
  assert.deepEqual([takes(), (await w.one()).start.account], [work, work]);
  await w.start(ownAccount, 'p');
  assert.deepEqual([takes(), (await w.one('antigravity', 'project=p')).start.account, takes(club)], [ownAccount, ownAccount, club]);
  assert.throws(() => takes('gone'), { code: 'cannot' });

  await assert.rejects(w.add('work'), { code: 'exists' });
  await w.ask('POST', '/api/agents/:id/accounts/:account', { id: 'antigravity', account: ownAccount }, { name: 'Home' });
  assert.deepEqual((await w.one()).accounts!.map(({ name }) => name), ['Home', 'Work', 'Club']);
  await w.start(null, 'p');
  await w.remove(work);
  assert.equal(takes(), ownAccount, 'the one of the settings is gone');
});

test('an account goes with its sign-in, but not from under a chat at work, and never the own one', { skip }, async (t) => {
  const w = worldOf(t);
  const work = await w.add('Work');
  w.environment({ agent: 'antigravity', account: work });
  assert.ok(readdirSync(w.folderOf(work)).includes('.gemini'));
  w.store.chats.add({ id: 'c', projectId: 'p', title: 'C', adapter: 'antigravity', options: { ...options, account: work }, folder: w.home, createdAt: 1 });
  w.store.chats.change('c', { background: [{ id: 'b', kind: 'command', title: 'npm test', startedAt: 1 }] as never });
  await assert.rejects(w.remove(work), { code: 'busy' });
  w.store.chats.change('c', { background: [] });
  w.stuck.add('c');
  await w.remove(work);
  assert.deepEqual([existsSync(w.folderOf(work)), w.ended, existsSync(path.join(w.home, '.gemini/who'))], [false, ['c', 'signed out, folder there'], true], 'first its chats end, then it is signed out, then its folder goes');
  assert.throws(() => w.environment({ agent: 'antigravity', account: work }), { code: 'cannot' });
  assert.equal(w.environment({ agent: 'antigravity', account: ownAccount }).HOME, w.home);
  await assert.rejects(w.remove(ownAccount), { code: 'cannot' });
});

test('agents see nothing of the accounts in our data', () => {
  for (const { open, secrets } of closedIn('/data', false)) assert.ok(secrets.includes('accounts/**') && !open.some((one) => one.startsWith('accounts')));
  assert.deepEqual([payerOf('antigravity', undefined), payerOf('antigravity', ownAccount), payerOf('antigravity', 'x')], ['antigravity', 'antigravity', 'antigravity@x']);
});

test('an account of Codex is signed in, copied into a terminal and signed out with its own folder', { skip }, async (t) => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'ct-accounts-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const store = openStore('');
  store.projects.add({ id: 'p', name: 'P', path: home, missing: false });
  const left: { at: string | undefined; wasThere: boolean }[] = [];
  const codex: Adapter = {
    ...scriptedAdapter(), id: 'codex', label: 'Codex', signIn: 'codex login', accountWords: () => ['-c', 'a="it\'s"'],
    leaveAccount: async ({ CODEX_HOME }) => { left.push({ at: CODEX_HOME, wasThere: existsSync(CODEX_HOME!) }); throw new Error('no network'); },
  };
  codex.abilities = { ...codex.abilities, copyInTerminal: 'codex fork {session}' };
  const given = () => ({ HOME: home });
  const accounts = accountsOn({ store, home: path.join(home, 'data'), news: () => {}, endRunner: async () => {}, lookAgain: () => {}, signOutOf: (agent, account) => agents.leaveAccount(agent, account) });
  const { of: environment } = environmentsOn(store, given, undefined, undefined, accounts.environmentOf);
  const agents = createAgents({ store, cards: ownCardsIn(path.join(home, 'data')), environment, accounts, now: Date.now, news: () => {}, adapters: { ids: () => ['codex'], of: async () => codex } });
  t.after(() => agents.close());
  const call = async (method: string, where: string, params: Record<string, string>, body?: unknown) => ((await accounts.routes.find((one) => one.method === method && one.path === where)!.run({ params, body } as never, null as never)) as { body?: { id: string } }).body;
  const { id: work } = (await call('POST', '/api/agents/:id/accounts', { id: 'codex' }, { name: 'Work' }))!;
  const folder = path.join(home, 'data/accounts/codex', work);
  const { id: never } = (await call('POST', '/api/agents/:id/accounts', { id: 'codex' }, { name: 'Never used' }))!;
  await call('DELETE', '/api/agents/:id/accounts/:account', { id: 'codex', account: never });
  assert.deepEqual([left, existsSync(path.join(home, '.codex'))], [[], false], 'one nobody has signed in is not signed out, and nothing is made for it');

  assert.equal((await agents.signInOf('codex', false, work)).command, `env CODEX_HOME='${folder}' codex login`);
  const chat = (account?: string) => ({ adapter: 'codex', projectId: 'p', options: { account } });
  assert.equal(await agents.copyOf(chat(work)), `env CODEX_HOME='${folder}' codex '-c' 'a="it'\\''s"' fork {session}`);
  for (const own of [undefined, ownAccount]) assert.equal(await agents.copyOf(chat(own)), null);

  t.mock.method(console, 'error', () => {});
  await call('DELETE', '/api/agents/:id/accounts/:account', { id: 'codex', account: work });
  assert.deepEqual([left, existsSync(folder), existsSync(path.join(home, '.codex'))], [[{ at: folder, wasThere: true }], false, true], 'it goes, also where nobody could be told');
});
