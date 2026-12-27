import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { commit, newFolder, put, sh } from '../../git/tests/repositories.ts';
import { openOutside, ownClock, read } from './help.ts';

const waitsFor = (file: string) => `until [ -e '${file}' ]; do sleep 0.05; done`;

test('a key taken back while its goals land: the one in the middle ends before its push, the one in line does not land, and the person still can', async (t) => {
  const r = await openOutside(t);
  const { w, folder, server, ask, device, begin, readies, working, makeKey, chatOf, core } = r;
  const gate = path.join(newFolder('gate'), 'go');
  core.settings.change('r', { landing: { how: 'merge-push', into: null, after: null }, tests: waitsFor(gate) });
  const taken = await makeKey({ name: 'Leaked', push: true });
  const ids = [await begin({}, taken), await begin({}, taken)] as const;
  for (const [at, id] of ids.entries()) {
    await working(id);
    put(w.store.chats.get(chatOf(id))!.folder, `${at}.txt`, 'x\n');
    await readies(id);
  }
  commit(folder, 'mine', { 'mine.txt': 'mine\n' });
  const before = [sh(folder, 'rev-parse', 'main'), sh(server, 'rev-parse', 'main')];
  const line = (id: string) => core.goals.lines([id])[0]!;
  for (const id of ids) assert.equal((await ask('POST', `/api/v1/goals/${id}/land`, taken)).status, 200);
  await until('its tests run', () => line(ids[0]).step === 'test');
  assert.equal(line(ids[1]).waitsToLand, 1);

  assert.equal((await ask('DELETE', `/api/keys/${taken.id}`, { key: device })).status, 200);
  assert.deepEqual([line(ids[1]).state, line(ids[1]).waitsToLand], ['ready', undefined]);
  put(path.dirname(gate), 'go', '');
  await until('it has ended', () => line(ids[0]).state !== 'landing');
  assert.deepEqual([line(ids[0]).state, line(ids[1]).state], ['needs-you', 'ready']);
  assert.match(line(ids[0]).question!.text, /^The key “Leaked” was taken back, so this was not landed/);
  assert.deepEqual([sh(folder, 'rev-parse', 'main'), sh(server, 'rev-parse', 'main')], before);
  assert.equal(sh(w.store.chats.get(chatOf(ids[0]))!.folder, 'status', '--porcelain'), '', 'no merge is left half done');

  await w.act({ type: 'goal-answer', goalId: ids[0], questionId: line(ids[0]).question!.id, text: 'Try again' });
  await until('the person has landed it', () => line(ids[0]).state === 'done');
  assert.ok(sh(server, 'ls-tree', '--name-only', 'main').includes('0.txt'));
});

test('a key taken back when the work is on the server already: the landing ends whole, and says that it was too late', async (t) => {
  const { w, server, ask, device, begin, readies, working, makeKey, chatOf, core } = await openOutside(t);
  const gate = path.join(newFolder('gate'), 'go');
  core.settings.change('r', { landing: { how: 'merge-push', into: null, after: waitsFor(gate) } });
  const taken = await makeKey({ name: 'Leaked', push: true });
  const id = await begin({}, taken);
  await working(id);
  put(w.store.chats.get(chatOf(id))!.folder, 'one.txt', 'x\n');
  await readies(id);
  await ask('POST', `/api/v1/goals/${id}/land`, taken);
  await until('it is pushed', () => core.goals.lines([id])[0]!.step === 'after');
  assert.equal((await ask('DELETE', `/api/keys/${taken.id}`, { key: device })).status, 200);
  put(path.dirname(gate), 'go', '');
  await until('it has landed', () => core.goals.get(id).state === 'done');
  assert.ok(sh(server, 'ls-tree', '--name-only', 'main').includes('one.txt'));
  assert.ok(w.of(chatOf(id), 'said').some(({ body }) => body.text.startsWith('The key “Leaked” was taken back too late')));
});

test('a key is shown once and stored hashed, has a name, its projects, a budget and an end', async (t) => {
  const { ask, device, w } = await openOutside(t);
  const endsAt = Date.now() + 1_000_000;
  const made = await ask('POST', '/api/keys', { key: device, body: { name: '  Nightly\nbuild ', projects: ['r'], repositories: ['Acme/Tool'], budget: 0.05, endsAt } });
  assert.match(made.body.secret, /^ct_[\w-]{43}$/);
  const { id, createdAt, ...its } = made.body.key;
  assert.deepEqual(its, { name: 'Nightly build', projects: ['r'], repositories: ['acme/tool'], budget: 0.05, waitMinutes: 60, free: false, push: false, endsAt, usedAt: null, over: false });

  const listed = await ask('GET', '/api/keys', { key: device });
  assert.match((await ask('GET', '/api/keys/guide', { key: device })).body.text, /^# The API/);
  assert.equal(listed.body.length, 2);
  assert.ok(!JSON.stringify(listed.body).includes(made.body.secret) && !/hash/i.test(JSON.stringify(listed.body)));
  const files = ['cindertrack.db', 'cindertrack.db-wal'].map((name) => readFileSync(path.join(w.home, name), 'latin1')).join('');
  assert.ok(files.includes('Nightly build') && !files.includes(made.body.secret.slice(3)), 'the key itself stands in no file');

  for (const wrong of [{ projects: [] }, { projects: ['nobody'] }, { budget: 0 }, { budget: 2 }, { name: '' }, { repositories: ['https://gitlab.com/a/b'] }, { more: 1 }]) {
    const { status } = await ask('POST', '/api/keys', { key: device, body: { name: 'x', projects: ['r'], budget: null, endsAt: null, ...wrong } });
    assert.ok(status === 400 || status === 404, `${JSON.stringify(wrong)}: ${status}`);
  }
});

test('no key: 401, a project not its own: 404', async (t) => {
  const { ask, key, device, begin, makeKey, address, w } = await openOutside(t);
  const goalId = await begin();
  const other = await makeKey({ name: 'Other', projects: ['p'] });
  const ways: [string, string][] = [
    ['POST', '/api/v1/goals'], ['GET', `/api/v1/goals/${goalId}`], ['GET', `/api/v1/goals/${goalId}/events`], ['POST', '/api/v1/ag-ui'], ['GET', '/api/v1/nothing'],
    ...['answer', 'send-back', 'land', 'drop'].map((what): [string, string] => ['POST', `/api/v1/goals/${goalId}/${what}`]),
  ];
  for (const [method, where] of ways) {
    assert.equal((await ask(method, where)).status, 401, `${where} without a key`);
    assert.equal((await ask(method, where, { key: device })).status, 401, `${where} with a device's sign-in`);
    if (where.includes(goalId)) assert.equal((await ask(method, where, { key: other.key, ...(method === 'POST' && { body: { text: 'x' } }) })).status, 404, `${where} with another key`);
  }
  // The other door is closed to a key: with it nobody reads the chats, makes keys or signs a device in.
  for (const [method, where] of [['GET', '/api/keys'], ['POST', '/api/keys'], ['GET', '/api/projects'], ['POST', '/api/codes'], ['GET', `/api/goals/${goalId}`], ['GET', '/api/devices']] as const)
    assert.equal((await ask(method, where, { key })).status, 401, where);
  assert.equal((await fetch(`${address}/api/v1/goals/${goalId}`, { headers: { cookie: `cindertrack-${new URL(address).port}=${device}` } })).status, 401, 'a cookie is no key');

  const wish = { wish: 'do it', provider: 'scripted' };
  for (const project of ['p', 'P', 'nobody', '../r', w.work]) assert.equal((await ask('POST', '/api/v1/goals', { key, body: { ...wish, project } })).status, 404, project);
  assert.equal((await ask('POST', '/api/v1/goals', { key, body: { ...wish, repository: 'https://github.com/acme/tool' } })).status, 404, 'a repository the key does not name');
  w.store.shown.setOff('r', Date.now());
  assert.equal((await ask('POST', '/api/v1/goals', { key, body: { ...wish, project: 'r' } })).status, 404, 'a project the person took off their list');
  assert.equal(w.store.goals.list().length, 1);
});

test('wrong keys are slowed, and a right one is not', async (t) => {
  const { ask, key } = await openOutside(t);
  const tries = [];
  for (let n = 0; n < 12; n++) tries.push(await ask('GET', '/api/v1/goals/x', { key: `ct_${n}` }));
  assert.deepEqual(tries.map(({ status }) => status), [...Array(10).fill(401), 429, 429]);
  assert.ok(tries.at(-1)!.body.error.seconds <= 60);
  assert.equal((await ask('GET', '/api/v1/goals/x', { key })).status, 404);
});

test('a key ends: at its time, and at once when it is taken back, with its open lines and the goals it has at work', async (t) => {
  const { clock, on } = ownClock();
  const { ask, begin, listen, makeKey, device, readies, working, core, w } = await openOutside(t, undefined, { clock });
  const short = await makeKey({ name: 'Short', endsAt: clock.now() + 5 * 60_000 });
  const taken = await makeKey({ name: 'Leaked' });
  const [ofShort, atWork, done] = [await begin({}, short), await begin({}, taken), await begin({}, taken)];
  await working(atWork);
  await readies(done);
  const lines = await Promise.all([listen(ofShort, undefined, short.key), listen(atWork, undefined, taken.key)]);
  const told = lines.map((line) => read(line));

  on(6);
  await told[0];
  assert.deepEqual((await ask('GET', `/api/v1/goals/${ofShort}`, short)).body.error.code, 'key-over');
  assert.equal(core.goals.get(ofShort).state, 'working', 'what it began goes on');

  assert.equal((await ask('DELETE', `/api/keys/${taken.id}`, { key: device })).status, 200);
  assert.equal((await told[1])!.some(({ body }) => body.state === 'working'), true, 'the line has ended');
  assert.equal((await ask('GET', `/api/v1/goals/${atWork}`, taken)).status, 401);
  assert.deepEqual([atWork, done].map((id) => core.goals.get(id).state), ['dropped', 'ready']);
  const chatId = core.goals.get(atWork).leadChatId;
  await until('the end of its agent', () => w.store.chats.get(chatId)!.turnId === null);
  assert.ok(w.of(chatId, 'said').some(({ body }) => body.text.includes('"Leaked" was taken back')));
  assert.equal((await ask('DELETE', `/api/keys/${taken.id}`, { key: device })).status, 404);
});
