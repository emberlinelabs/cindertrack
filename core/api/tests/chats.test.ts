import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import { until } from '../../chats/tests/world.ts';
import type { Clock } from '../../chats/clock.ts';
import { began, openOutside, over, ownClock, person, read, works } from './help.ts';

const says = (full: string): Step => ({ type: 'words', itemId: 'w{n}', who: 'agent', full });
const question: Step = { type: 'ask', askId: 'a1', ask: { kind: 'question', questions: [{ id: 'q', text: 'Red or blue?', options: [{ id: 'o1', label: 'Red' }, { id: 'o2', label: 'Blue' }], many: false, free: false }] } };
const permission: Step = { type: 'ask', askId: 'a2', ask: { kind: 'permission', act: { kind: 'run', command: 'rm -r /' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }] } };

async function open(t: TestContext, script: Script = {}, more: { clock?: Clock } = {}) {
  const its = await openOutside(t, { 'do it': works, quick: [began, person, says('Here it is'), over], more: [began, person, says('And more'), over], asks: [began, person, question, { step: 'await', command: 'answer' }, says('Red it is'), over], permission: [began, person, permission, ...works.slice(2)], ...script }, more);
  const { ask, key, w } = its;
  const start = async (text: string, headers = {}, by = key): Promise<string> => {
    const { status, body } = await ask('POST', '/api/v1/chats', { key: by, headers, body: { project: 'Tool', text, provider: 'scripted' } });
    assert.equal(status, 202, JSON.stringify(body));
    return body.chatId;
  };
  const see = async (chatId: string, by = key) => (await ask('GET', `/api/v1/chats/${chatId}`, { key: by })).body;
  const press = (chatId: string, what: string, body?: object, headers = {}, by = key) => ask('POST', `/api/v1/chats/${chatId}/${what}`, { key: by, body, headers });
  const comes = async (chatId: string, state: string, by = key) => {
    while ((await see(chatId, by)).state !== state);
  };
  const hear = async (chatId: string, last?: string, enough?: Parameters<typeof read>[1]) => read(await its.call('GET', `/api/v1/chats/${chatId}/events`, { key, headers: last === undefined ? {} : { 'last-event-id': last } }), enough);
  const infos = (chatId: string) => w.store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 50).items.flatMap((item) => (item.kind === 'said' ? [item.body.text] : []));
  return { ...its, start, see, press, comes, hear, infos };
}

test('a chat is begun in a folder of its own, goes on with one more message, and is followed until it rests', async (t) => {
  const { start, see, press, comes, hear, w, folder, infos, call, key } = await open(t);
  const chatId = await start('quick', { 'idempotency-key': 'one' });
  assert.equal(await start('quick', { 'idempotency-key': 'one' }), chatId, 'sent again it is the same chat');
  const both = await Promise.all([1, 2, 3].map(() => start('quick', { 'idempotency-key': 'at once' })));
  assert.equal(new Set(both).size, 1, 'also at the same moment');
  const chat = w.store.chats.get(chatId)!;
  assert.ok(chat.folder !== folder && chat.branch !== null && chat.options.permission === 'ask');
  await until('who began it', () => infos(chatId).some((text) => text.includes('"CI"')));

  const told = await hear(chatId);
  const [last] = told.slice(-1);
  assert.ok(told.some(({ body }) => body.text === 'Here it is'));
  assert.deepEqual([last!.body.state, last!.body.ended, last!.body.branch], ['resting', 'done', chat.branch]);
  assert.match(last!.id, /^\d+-\d+$/);
  assert.equal((await call('GET', `/api/v1/chats/${chatId}/events`, { key, headers: { 'last-event-id': last!.id } })).status, 204, 'there is nothing more');

  for (let n = 0; n < 2; n++) assert.equal((await press(chatId, 'messages', { text: 'more' }, { 'idempotency-key': 'two' })).status, 200);
  await comes(chatId, 'resting');
  const more = await hear(chatId, last!.id);
  assert.deepEqual(more.flatMap(({ body }) => (body.text ? [body.text] : [])), ['And more'], 'only what is new, and one message only once');
  assert.equal(JSON.stringify([told, more, await see(chatId)]).includes(folder), false, 'no path of this computer is told');
});

test('a call names an effort and a branch, is told what it could name, and decides nothing a key or a project does', async (t) => {
  const { ask, key, w, folder } = await open(t);
  execFileSync('git', ['-C', folder, 'branch', 'next']);
  const { body: offers } = await ask('GET', '/api/v1/offers', { key });
  assert.deepEqual([offers.projects.map(({ name }: { name: string }) => name), offers.levels], [['Tool'], ['saver', 'balanced', 'thorough']]);
  assert.ok(offers.projects[0].land.includes('commit') && !offers.projects[0].land.includes('merge-push'), 'what its key may not do is not offered');
  const [agent] = offers.agents.filter((one: { provider: string }) => ['scripted'].includes(one.provider));
  assert.ok(agent, JSON.stringify(offers.agents));
  assert.equal(JSON.stringify(offers).includes(folder), false, 'no path of this computer is told');
  assert.equal((await ask('GET', '/api/v1/offers', { key: 'ct_wrong' })).status, 401);

  const post = (more: object) => ask('POST', '/api/v1/chats', { key, body: { project: 'Tool', text: 'quick', provider: 'scripted', ...more } });
  const { status, body } = await post({ branch: 'next' });
  assert.equal(status, 202, JSON.stringify(body));
  assert.equal(w.store.chats.get(body.chatId)!.cutFrom, 'next');
  assert.equal((await post({ branch: 'nowhere' })).body.error.code, 'no-branch');
  assert.equal((await ask('POST', '/api/v1/goals', { key, body: { project: 'Tool', wish: 'quick', provider: 'scripted', branch: 'nowhere' } })).body.error.code, 'no-branch');
  const [model] = agent.models.filter(({ efforts }: { efforts: string[] }) => efforts.length > 0);
  if (model) {
    const chosen = await post({ model: model.model, effort: model.efforts[0] });
    assert.equal(w.store.chats.get(chosen.body.chatId)!.options.effort, model.efforts[0]);
    assert.equal((await post({ model: model.model, effort: 'endless' })).body.error.code, 'no-effort');
  }
  for (const wish of [{ permission: 'free' }, { token: 'x' }]) assert.equal((await post(wish)).status, 400, 'not a call\'s to say');
});

test('it answers what the agent asks and never for the person, stops, and holds on over the end of the core', async (t) => {
  const { start, see, press, comes, infos, restart } = await open(t);
  const chatId = await start('asks');
  await comes(chatId, 'needs-you');
  const { question: asked } = await see(chatId);
  assert.deepEqual([asked.text, asked.options, asked.for], ['Red or blue?', ['Red', 'Blue'], 'you']);
  assert.equal((await press(chatId, 'answer', { text: 'Green' })).body.error.code, 'wrong-answer');
  assert.equal((await press(chatId, 'answer', { text: 'Red', question: 'ask-0' })).body.error.code, 'other-question');
  assert.equal((await press(chatId, 'answer', { text: 'Red', question: asked.id })).status, 200);
  await comes(chatId, 'resting');
  assert.equal((await press(chatId, 'answer', { text: 'Red' })).body.error.code, 'asks-nothing');

  const careful = await start('permission');
  await comes(careful, 'needs-you');
  const its = (await see(careful)).question;
  assert.ok(its.for === 'person' && !its.text.includes('rm -r'));
  assert.equal((await press(careful, 'answer', { text: 'yes' })).body.error.code, 'not-yours');

  assert.equal((await press(careful, 'stop')).status, 200);
  await comes(careful, 'resting');
  assert.equal((await see(careful)).ended, 'stopped');
  assert.equal(infos(careful).length, 1, 'whoever stops it needs no word of why');
  await restart();
  assert.equal((await press(careful, 'messages', { text: 'more' })).status, 200, 'the next core knows whose it is');
  while ((await see(careful)).ended !== 'done');
});

test('what CinderTrack asks by itself, such as whether other agents may help, takes the person and no key', async (t) => {
  const { start, see, press, comes, w } = await open(t);
  const chatId = await start('do it');
  w.core.settings.change('all', { level: 'saver' });
  const started = (await w.core.desk.call(chatId, 'helper_start', { task: 'quick' }, new AbortController().signal))!;
  assert.match(started.text, /the person is asked first/);
  await comes(chatId, 'needs-you');
  const { question: asked } = await see(chatId);
  assert.deepEqual([asked.for, asked.options], ['person', []]);
  for (const text of ['Allow', 'Change to Balanced']) assert.equal((await press(chatId, 'answer', { text })).body.error.code, 'not-yours');
  assert.equal(w.store.helpers.ofParent(chatId).length, 0);
});

test('in a chat of a key with a budget only agents help whose use can be reckoned', async (t) => {
  const { start, makeKey, w } = await open(t);
  const { key, id } = await makeKey();
  w.core.settings.change('all', { level: 'balanced' });
  const chatId = await start('do it', {}, key);
  assert.equal(w.core.programs.mayHelp(chatId, 'gemini'), true);
  w.store.api.keys.change(id, { budget: 0.1 });
  assert.deepEqual(['claude', 'gemini'].map((agent) => w.core.programs.mayHelp(chatId, agent)), [true, false]);
  const { ok, text } = (await w.core.desk.call(chatId, 'helper_start', { task: 'quick', provider: 'Gemini CLI' }, new AbortController().signal))!;
  assert.deepEqual([ok, /key that has a budget, and what Gemini CLI uses/.test(text)], [false, true], text);
  const looked = (await w.core.desk.call(chatId, 'helper_look', { agents: 'all' }, new AbortController().signal))!;
  assert.doesNotMatch(looked.text, /provider "(gemini|pi|opencode)"/);
  // The person's own chats are bound by no key.
  assert.equal(w.core.programs.mayHelp('mine', 'gemini'), true);
});

test('a key reaches the chats it began and no others, and no more at once than it may', async (t) => {
  const { start, press, ask, key, makeKey, begin, w, working } = await open(t);
  const other = await makeKey();
  const chatId = await start('do it');
  const own = await ask('GET', `/api/v1/chats/${chatId}`, { key: other.key });
  assert.deepEqual([own.status, own.body.error.code], [404, 'not-found']);
  for (const what of ['messages', 'answer', 'stop']) assert.equal((await press(chatId, what, { text: 'x' }, {}, other.key)).status, 404);
  assert.equal((await ask('GET', `/api/v1/chats/${chatId}/events`, { key: other.key })).status, 404);
  // The person's own.
  w.store.chats.add({ id: 'mine', projectId: 'r', title: 'Mine', adapter: 'scripted', folder: '/', createdAt: 1, options: { model: null, effort: null, permission: 'ask', fast: false } });
  assert.equal((await ask('GET', '/api/v1/chats/mine', { key })).status, 404);
  assert.equal((await ask('POST', '/api/v1/chats', { key, body: { project: 'p', text: 'x', provider: 'scripted' } })).status, 404, 'a project it does not name');

  await working(await begin());
  for (let n = 0; n < 3; n++) await start('do it');
  const sixth = async (where: string, body: object) => (await ask('POST', where, { key, body: { project: 'r', provider: 'scripted', ...body } })).body.error?.code;
  assert.deepEqual([await sixth('/api/v1/chats', { text: 'do it' }), await sixth('/api/v1/goals', { wish: 'do it' })], ['too-many-goals', 'too-many-goals']);
  assert.equal((await press(chatId, 'messages', { text: 'more' })).status, 200, 'one that is at work takes words all the same');
});

test('the budget counts chats and goals together: what is used up stops the chat and begins nothing', async (t) => {
  const { start, ask, makeKey, comes, see, press, infos, w } = await open(t);
  const refused = await ask('POST', '/api/v1/chats', { key: (await makeKey({ budget: 0.1 })).key, body: { project: 'r', text: 'do it', provider: 'scripted' } });
  assert.equal(refused.body.error.code, 'no-meter');

  // Here is no agent with a meter: the key gets its budget afterwards, and what is used is said.
  const { key, id } = await makeKey();
  const chatId = await start('do it', {}, key);
  let share = 0.04;
  w.core.goals.spentBy = () => ({ share, tokens: 0 });
  w.store.api.keys.change(id, { budget: 0.1 });
  const used = { type: 'used', input: 1, cacheRead: 0, cacheWritten: 0, output: 1, model: 'big' } as const;
  w.core.programs.heard(chatId, used);
  assert.deepEqual([(await see(chatId, key)).state, (await see(chatId, key)).used], ['working', 0.04]);
  share = 0.1;
  w.core.programs.heard(chatId, used);
  await comes(chatId, 'resting', key);
  assert.ok(infos(chatId).some((text) => text.includes('budget')));
  for (const { status, body } of [await press(chatId, 'messages', { text: 'more' }, {}, key), await ask('POST', '/api/v1/chats', { key, body: { project: 'r', text: 'x', provider: 'scripted' } }), await ask('POST', '/api/v1/goals', { key, body: { project: 'r', wish: 'x', provider: 'scripted' } })])
    assert.deepEqual([status, body.error.code], [429, 'budget-used']);
});

test('a lower budget that is used up already stops its chats at once, not with the next thing they use', async (t) => {
  const { start, ask, device, makeKey, comes, infos, w } = await open(t);
  const { key, id } = await makeKey();
  const chatId = await start('do it', {}, key);
  await comes(chatId, 'working', key);
  w.core.goals.spentBy = () => ({ share: 0.2, tokens: 0 });
  const { over: _, usedAt: __, createdAt: ___, id: ____, ...its } = (await ask('GET', '/api/keys', { key: device })).body.find((one: { id: string }) => one.id === id);
  assert.equal((await ask('POST', `/api/keys/${id}`, { key: device, body: { ...its, budget: 0.1 } })).status, 200);
  await until('its turn is over', () => w.store.chats.get(chatId)!.turnId === null && infos(chatId).some((text) => text.includes('budget')));
});

test('a chat the key could not begin any more gets no more words of it; it still reads it, answers it and stops it', async (t) => {
  const { start, press, see, comes, makeKey, w } = await open(t);
  const { key, id } = await makeKey();
  const chatId = await start('asks', {}, key);
  await comes(chatId, 'needs-you', key);
  const send = async () => (await press(chatId, 'messages', { text: 'more' }, {}, key)).body.error?.code;
  const { options } = w.store.chats.get(chatId)!;
  w.store.api.keys.change(id, { projects: ['p'] });
  assert.equal(await send(), 'place-closed');
  w.store.api.keys.change(id, { projects: ['r'], budget: 0.1 });
  assert.equal(await send(), 'no-meter');
  w.store.api.keys.change(id, { budget: null });
  w.store.chats.change(chatId, { options: { ...options, permission: 'free' } });
  assert.equal(await send(), 'not-free');
  w.store.api.keys.change(id, { free: true, projects: ['p'] });
  assert.equal((await see(chatId, key)).state, 'needs-you');
  assert.deepEqual([(await press(chatId, 'answer', { text: 'Red' }, {}, key)).status, (await press(chatId, 'stop', undefined, {}, key)).status], [200, 200]);
  w.store.api.keys.change(id, { projects: ['r'] });
  assert.equal(await send(), undefined, 'and goes on once it may again');
});

test('a chat at rest is not woken by a key that could not begin it any more', async (t) => {
  const { start, press, comes, makeKey, w } = await open(t);
  const { key, id } = await makeKey();
  const chatId = await start('quick', {}, key);
  await comes(chatId, 'resting', key);
  const turns = () => w.of(chatId, 'turn').length;
  const before = turns();
  w.store.api.keys.change(id, { projects: ['p'] });
  const refused = await press(chatId, 'messages', { text: 'more' }, {}, key);
  assert.deepEqual([refused.status, refused.body.error.code, w.line(chatId).state, turns()], [409, 'place-closed', 'resting', before]);
  assert.ok(!w.said(chatId).some((text) => text.includes('more')));
});

test('a question that waits too long and a key that is taken back stop its chats', async (t) => {
  const time = ownClock();
  const { start, comes, see, infos, ask, device, keyId, w } = await open(t, {}, { clock: time.clock });
  const asks = await start('asks');
  await comes(asks, 'needs-you');
  time.on(59);
  assert.equal((await see(asks)).state, 'needs-you');
  time.on(2);
  await comes(asks, 'resting');
  await until('why', () => infos(asks).some((text) => text.includes('60 minutes')));

  const works = await start('do it');
  await comes(works, 'working');
  assert.equal((await ask('DELETE', `/api/keys/${keyId}`, { key: device })).status, 200);
  await until('its turn is over', () => w.store.chats.get(works)!.turnId === null && infos(works).some((text) => text.includes('taken back')));
  assert.equal((await ask('GET', `/api/v1/chats/${works}`, { key: 'ct_x' })).status, 401);
});
