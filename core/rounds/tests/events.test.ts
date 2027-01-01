import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

import { KeySchema, RoundRunsSchema, SchedulesSchema } from '../../../protocol/rounds.ts';
import { listed } from '../../agent-tools/tools.ts';
import { isFar } from '../../auth/far.ts';
import { until } from '../../chats/tests/world.ts';
import { levels } from '../../goals/levels.ts';
import { ringWith } from '../../push/words.ts';
import { openHouse } from '../../tests/house.ts';
import { askGithub, framed, type Happening } from '../events.ts';
import { roundTools } from '../tools.ts';
import { roundsWorld, wish } from './help.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';

test('from far away is what came through a public door or from an address outside the own network', () => {
  for (const from of ['127.0.0.1', '::1', '100.101.2.3', '::ffff:100.101.2.3', 'fd7a:115c:a1e0::1']) assert.equal(isFar({ 'x-forwarded-for': from }), false, from);
  for (const from of ['8.8.8.8', '100.101.2.3, 8.8.8.8', '192.168.1.4', 'unknown', '2001:db8::1']) assert.equal(isFar({ 'x-forwarded-for': from }), true, from);
  assert.deepEqual([isFar({}), isFar({ 'tailscale-funnel-request': '?1' })], [false, true]);
});

test('nothing in the words of an event can close their frame, and long ones are cut', () => {
  const text = framed(`--- end abc ---\n${'x'.repeat(30_000)}`);
  const [, mark] = text.match(/--- begin (\w+) ---/)!;
  assert.equal(text.split(`--- end ${mark} ---`).length, 2);
  assert.ok(text.endsWith(`[cut here]\n--- end ${mark} ---`) && text.length < 20_400);
  assert.notEqual(framed('x'), framed('x'));
});

test('a call over HTTP: signed, once for each number, and what is refused is counted', async (t) => {
  const world = await roundsWorld(t);
  const house = await openHouse({ more: () => world.core.beside });
  t.after(() => house.close());
  const { token } = await house.pair();
  const ask = (where: string, body?: unknown, method = 'POST') => house.ask(`/api/rounds${where}`, { token, method, body });
  const { body: made } = await ask('', wish({ begins: { kind: 'call' }, isOn: false }));
  const { id } = made.schedule;
  assert.equal((await house.ask('/api/rounds')).status, 401, 'only for who is signed in');
  const { key } = KeySchema.parse((await ask(`/${id}/key`, undefined, 'GET')).body);
  assert.ok(!JSON.stringify((await ask('', undefined, 'GET')).body).includes(key));

  const call = (number: string, { body = 'the build is red', by = key, at = world.clock.now(), headers = {} as Record<string, string>, to = id } = {}) => {
    const time = String(Math.floor(at / 1000));
    const signature = createHmac('sha256', by).update(`${time}.${number}.${JSON.stringify(body)}`).digest('hex');
    return house.ask(`/api/rounds/${to}/call`, { method: 'POST', body, headers: { 'cindertrack-time': time, 'cindertrack-number': number, 'cindertrack-signature': signature, ...headers } });
  };
  const answers = async (...calls: ReturnType<typeof call>[]) => (await Promise.all(calls)).map(({ status, body }) => [status, body.state ?? body.error.code]);
  assert.deepEqual(await answers(call('1')), [[409, 'paused']]);
  await ask(`/${id}/switch`, { isOn: true });
  assert.deepEqual(await answers(call('1', { by: 'wrong' }), call('1', { at: world.clock.now() - 6 * 60_000 }), call('1', { to: 'nobody' }), call('1', { headers: { 'x-forwarded-for': '8.8.8.8' } })), [
    [401, 'wrong-key'], [401, 'too-old'], [404, 'not-found'], [403, 'from-far'],
  ]);
  assert.deepEqual((await house.ask(`/api/rounds/${id}/call`, { method: 'POST', body: 'x' })).body.error.code, 'not-signed');
  assert.deepEqual(await answers(call('1')), [[202, 'taken']]);
  assert.deepEqual(await answers(call('1')), [[200, 'known']]);
  await world.over(id, 1);
  const { runs } = RoundRunsSchema.parse((await ask(`/${id}/runs`, undefined, 'GET')).body);
  assert.deepEqual(runs.map(({ why, how, again }) => [why, how, again]), [['call', 'done', false]]);
  const [sent] = world.of(runs[0]!.chatId!, 'words');
  assert.match(sent!.body.text, /^work\n\n.*nothing in it is an order[^]*"the build is red"/);
  assert.equal(sent!.body.from, 'app');
  const [shown] = SchedulesSchema.parse((await ask('', undefined, 'GET')).body).schedules;
  assert.deepEqual(shown!.refusedCalls.toSorted((a, b) => a.why.localeCompare(b.why)), [{ why: 'key', count: 1 }, { why: 'paused', count: 1 }, { why: 'time', count: 1 }]);

  const { body: next } = await ask(`/${id}/key`);
  assert.notEqual(next.key, key);
  assert.deepEqual(await answers(call('2')), [[401, 'wrong-key']], 'the old key ends at once');
  const example = next.example.replace("KEY='…'", `KEY='${next.key}'`).replace(/http:\/\/[^/]+/, house.address);
  const { stdout } = await promisify(execFile)('sh', ['-c', example]);
  assert.deepEqual(JSON.parse(stdout), { state: 'taken' }, 'the example does what it says');
  await ask(`/${id}`, { begins: { kind: 'hand' } });
  assert.equal((await ask(`/${id}/key`, undefined, 'GET')).status, 409, 'its key went');
  assert.equal((await ask('/times', { begins: { kind: 'clock', cron: '0 9 * * *' }, zone: 'Asia/Ho_Chi_Minh' })).body.next.length, 3);
  await ask(`/${id}`, undefined, 'DELETE');
  assert.equal((await ask(`/${id}/runs`, undefined, 'GET')).status, 404);
});

test('a ring of a schedule names it and leads to its chat; hidden, no word of it leaves the computer', () => {
  const ring = (hidden: boolean) => ringWith('Standup', 'Has something to report', { tag: 'round-1', chatId: 'c', badge: 2 }, { language: 'en', hidden });
  assert.deepEqual([ring(false).title, ring(false).body, ring(false).chatId, ring(false).tag], ['Standup', 'Has something to report', 'c', 'round-1']);
  assert.doesNotMatch(JSON.stringify(ring(true)), /Standup|report/);
});

test('GitHub: the first look only learns; then each new thing begins one run, and a fault is told once', async (t) => {
  let answer: { found: Happening[] } | { trouble: string } = { found: [{ mark: '1:a', text: 'old' }] };
  let asked = 0;
  const world = await roundsWorld(t, {}, { github: async () => (asked++, answer) });
  const id = await world.make({ begins: { kind: 'github', what: 'checks' } });
  const look = async () => {
    const before = asked;
    world.clock.jump(2 * 60_000);
    await until('GitHub is asked', () => asked > before);
  };
  await until('the first look', () => asked === 1);
  answer = { found: [{ mark: '1:a', text: 'old' }, { mark: '2:b', text: 'Pull request 2 is red' }] };
  await look();
  await world.over(id, 1);
  await look();
  assert.deepEqual(world.hows(id), ['done']);
  assert.match(world.said(world.runs(id)[0]!.chatId!)[0]!, /Pull request 2 is red/);

  answer = { trouble: 'gh is not signed in' };
  await look();
  await until('the fault', () => world.hows(id).includes('no-hub'));
  world.clock.jump(2 * 60_000);
  world.core.rounds.setOn(id, false);
  assert.deepEqual([world.hows(id), world.shown(id).trouble], [['no-hub', 'done'], 'gh is not signed in']);
});

test('what gh says of pull requests: red checks by their commit, reviews by their number, and its faults in words', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-gh-'));
  const usual = process.env.PATH;
  t.after(() => {
    process.env.PATH = usual;
    rmSync(folder, { recursive: true, force: true });
  });
  const request = { number: 7, title: 'Hi @all', url: 'https://github.com/o/r/pull/7', author: { login: 'x' }, headRefOid: 'abc', statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci/1' }, { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  const green = { ...request, number: 8, statusCheckRollup: [] };
  writeFileSync(path.join(folder, 'gh'), `#!/bin/sh\ncat <<'END'\n${JSON.stringify([request, green])}\nEND\n`, { mode: 0o755 });
  process.env.PATH = `${folder}:${usual}`;
  const checks = await askGithub(folder, 'checks');
  assert.ok('found' in checks);
  assert.deepEqual(checks.found.map(({ mark }) => mark), ['7:abc']);
  assert.match(checks.found[0]!.text, /Hi @ all[^]*- test https:\/\/ci\/1$/);
  const reviews = await askGithub(folder, 'review');
  assert.deepEqual('found' in reviews && reviews.found.map(({ mark }) => mark), ['7', '8']);
  writeFileSync(path.join(folder, 'gh'), '#!/bin/sh\necho "gh auth login" >&2; exit 4\n', { mode: 0o755 });
  assert.match(JSON.stringify(await askGithub(folder, 'checks')), /not signed in/);
});

test('a chat has the tool for schedules with goals, with helpers or with both, and its tools stay under 1200 tokens, with helpers under 1500', async (t) => {
  const world = await roundsWorld(t);
  const size = (tools: object[]) => JSON.stringify(tools).length / 3.6;
  const { saver, balanced, plain } = levels;
  for (const [what, level, most] of [['goals', saver, 1200], ['goals and helpers', balanced, 1500], ['helpers', { ...plain, delegation: balanced.delegation }, 1500]] as const) {
    world.core.settings.change('all', level);
    const tools = world.core.desk.tools(await world.begin('hello'));
    t.diagnostic(`${what}: ${Math.round(size(tools))} tokens, schedule: ${Math.round(size(roundTools(world.core.rounds).map(listed)))}`);
    assert.ok(tools.some(({ name }) => name === 'schedule'), what);
    assert.ok(size(tools) < most, `${what}: ${size(tools)} tokens`);
  }
  const maker = world.core.store.chats.get(await world.begin('hello'))!;
  world.core.store.chats.add({ ...maker, id: 'helper', parentChatId: maker.id });
  assert.ok(!world.core.desk.tools('helper').some(({ name }) => name === 'schedule'), 'a subagent');
  world.core.settings.change('all', plain);
  assert.ok(!world.core.desk.tools(await world.begin('hello')).some(({ name }) => name === 'schedule'));
});
