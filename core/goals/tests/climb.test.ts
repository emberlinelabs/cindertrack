import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import { orderIn } from '../../../protocol/orders.ts';
import { deskWorld } from '../../agent-tools/tests/help.ts';
import { changeOptions } from '../../chats/change.ts';
import { openWorld, options, until } from '../../chats/tests/world.ts';
import { openStore } from '../../store/open.ts';

const steps = ['low', 'medium', 'high'];

async function climbWorld(t: TestContext, climbs: string[] | null = steps) {
  const all = deskWorld(t);
  const { store, goals, call, write } = all;
  store.chats.change('maker', { options: { ...options, permission: 'free', effort: 'low', ...(climbs && { climbs }) } });
  await all.openGoal();
  let count = 0;
  /** Red tests, by default with other files than the time before. */
  const red = (command = 'false', isAnother = true) => {
    if (isAnother) write('work.txt', `try ${++count}\n`);
    return call('goal_prove', { kind: 'tests', command });
  };
  const { id } = goals.lines()[0]!;
  const climbed = async () => (await goals.page(id)).efforts?.map(({ effort, why }) => `${effort} ${why}`);
  return { ...all, id, red, climbed, line: () => goals.lines([id])[0]!, effort: () => store.chats.get('maker')!.options.effort };
}

test('the second red proof in a row, with other files between, is one step; the talk says why, and nobody is asked', async (t) => {
  const { red, effort, climbed, said, line, goals, id, sent } = await climbWorld(t);
  assert.doesNotMatch((await red()).text, /room to think/);
  assert.equal(effort(), 'low');
  assert.match((await red()).text, /failed.*more room to think from your next turn on.*end this one/s);
  assert.deepEqual([effort(), await climbed(), line().state], ['medium', ['low begin', 'medium red'], 'working']);
  assert.match(said.at(-1)!, /maker info: The tests failed twice.*: Medium$/);
  // Its turn is over: it goes on at once, and once.
  assert.equal(await goals.stoppedShort(id, 'done', { mayRemind: true }), true);
  assert.equal(orderIn(sent.at(-1)!.text)!.key, 'climbed');
  assert.equal(sent.length, 1);
});

test('what no effort helps with is no fact: the same files, a command that is not there, green between, another chat', async (t) => {
  const { red, effort, addChat, goals, id, call } = await climbWorld(t);
  await red();
  await red('false', false);
  assert.equal(effort(), 'low', 'the same files');
  await red('true');
  await red();
  assert.equal(effort(), 'low', 'green between');
  await red('true');
  for (let time = 0; time < 3; time++) await red('no-such-program-here');
  assert.equal(effort(), 'low', 'nothing to run');
  addChat('helper', 'free', 'maker');
  goals.join(id, 'helper', 'breaker');
  await red();
  await call('goal_prove', { kind: 'tests', command: 'false' }, 'helper');
  assert.equal(effort(), 'low', 'not the maker');
});

test('"ready" refused as often as patience allows goes up in place of the question; at the top the person is asked as ever', async (t) => {
  const { call, effort, line, climbed } = await climbWorld(t, ['low', 'medium']);
  await call('goal_ready');
  await call('goal_ready');
  assert.match((await call('goal_ready')).text, /Not ready.*more room to think/);
  assert.deepEqual([line().state, effort(), await climbed()], ['working', 'medium', ['low begin', 'medium not-ready']]);
  for (let time = 0; time < 2; time++) await call('goal_ready');
  assert.match((await call('goal_ready')).text, /the person was asked/);
  assert.deepEqual([line().state, effort()], ['needs-you', 'medium']);
});

test('a turn that ended short goes on with more, also at the level Frugal; one that was stopped or failed is no fact', async (t) => {
  const { goals, id, effort, sent, line } = await climbWorld(t);
  assert.equal(await goals.stoppedShort(id, 'done', { mayRemind: true }), true);
  assert.deepEqual([effort(), orderIn(sent[0]!.text)!.key], ['medium', 'climbed']);
  assert.equal(await goals.stoppedShort(id, 'stopped'), false);
  assert.deepEqual([effort(), line().state], ['medium', 'needs-you']);
});

test('faults that are left twice after a reading, and a goal that was sent back; what the person decides anew is none', async (t) => {
  const { goals, id, call, addChat, effort, climbed, sent, settings, passes } = await climbWorld(t, ['low', 'medium', 'high', 'xhigh']);
  settings.change('p', { goOnAfter: 1 });
  await call('goal_ask', { question: 'Up?', options: ['Yes', 'No'], recommend: 0, easyToChange: true });
  passes(60_000);
  addChat('reader');
  goals.join(id, 'reader', 'reader');
  const reads = (found: number, fixed: number) => call('goal_prove', { kind: 'read', text: 'Read', found, fixed }, 'reader');
  await reads(2, 0);
  assert.equal(effort(), 'low');
  await reads(2, 1);
  assert.equal(effort(), 'medium');
  const toReady = async () => { await call('goal_prove', { kind: 'tests', command: 'true' }); await call('goal_ready'); };
  await toReady();
  await goals.decideAnew(id, (await goals.page(id)).decided![0]!.id, 'No');
  assert.equal(effort(), 'medium');
  await toReady();
  goals.sendBack(id, 'Not like this');
  assert.deepEqual([effort(), await climbed(), sent.at(-1)!.text], ['high', ['low begin', 'medium faults', 'high sent-back'], 'Not like this']);
});

test('the choice of the person ends it, and a goal at its cap asks for more plan first', async (t) => {
  const one = await climbWorld(t);
  await one.red();
  changeOptions(one.store, 'maker', { effort: 'high' }, null, 1);
  await one.red();
  assert.deepEqual([one.effort(), one.store.chats.get('maker')!.options.climbs], ['high', undefined]);

  const other = await climbWorld(t);
  other.store.goals.change(other.id, { capShare: 0.01 });
  other.turns.push({ chatId: 'maker', adapter: 'claude', model: 'claude-opus-5-6', from: other.clock.now, to: null, used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 500_000_000 } });
  assert.ok(other.goals.left(other.id) <= 0);
  await other.red();
  await other.red();
  assert.equal(other.effort(), 'low');
});

test('a new goal in the same chat begins at the bottom again', async (t) => {
  const { red, call, effort, goals, id } = await climbWorld(t);
  await red();
  await red();
  goals.drop(id);
  assert.equal(effort(), 'medium');
  await call('goal_open', { title: 'Next', wish: 'Another' });
  assert.equal(effort(), 'low');
});

test('without the steps nothing of it happens', async (t) => {
  const { red, effort, climbed, line, call } = await climbWorld(t, null);
  const texts = [await red(), await red(), await red()].map(({ text }) => text);
  assert.doesNotMatch(texts.join(), /room to think/);
  for (let time = 0; time < 3; time++) await call('goal_ready');
  assert.deepEqual([effort(), await climbed(), line().state], ['low', undefined, 'needs-you']);
});

test('killed right after the step, before anything is told: the step, its reason and the word to the agent are all there, or none', async (t) => {
  for (const cut of ['in it', 'after it']) {
    const { store, id, folder } = await climbWorld(t);
    store.beginRun('maker', 'run');
    const child = spawn(process.execPath, [path.join(import.meta.dirname, 'climb-child.ts'), path.join(folder, '../store.db'), id, cut], { stdio: 'inherit' });
    const [, signal] = await once(child, 'exit');
    assert.equal(signal, 'SIGKILL');
    const after = openStore(path.join(folder, '../store.db'));
    const isThere = cut === 'after it';
    const { effort } = after.chats.get('maker')!.options;
    const told = after.outbox.toTell('maker').filter(({ command }) => command.type === 'change');
    const history = after.settings.get(id, 'efforts') as unknown[];
    after.close();
    assert.deepEqual([effort, told.length, history.length], isThere ? ['medium', 1, 2] : ['low', 0, 1], cut);
  }
});

const act = (name: string, input: object): Step => ({ step: 'tool', name, input: input as Record<string, unknown> });
const turn = (...some: Step[]): Step[] => [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, ...some, { type: 'turn-over', turnId: 't{n}', how: 'done' }];

test('red, red, green ends ready without a press; the runner is told real efforts and never of the climbing', async (t) => {
  const tests = { kind: 'tests', command: 'test -f good.txt' };
  const script: Script = {
    go: turn(act('goal_open', { title: 'Hard', wish: 'Do it' }), { step: 'run', command: 'echo 1 > a.txt' }, act('goal_prove', tests), { step: 'run', command: 'echo 2 > a.txt' }, act('goal_prove', tests)),
    '*': turn({ step: 'run', command: 'echo ok > good.txt' }, act('goal_prove', tests), act('goal_ready', {})),
  };
  const world = await openWorld(t, script);
  const chatId = await world.begin('go', { options: { model: 'big', effort: 'low', permission: 'free', fast: false, climbs: ['low', 'high'] } });
  const input = JSON.stringify(await until('its start', () => { try { return world.startOf(chatId); } catch { return null; } }));
  assert.match(input, /"effort":"low"/);
  assert.doesNotMatch(input, /climbs/);
  await until('ready', () => world.core.goals.lines()[0]?.state === 'ready');
  assert.deepEqual([world.of(chatId, 'ask').length, world.chat(chatId).options.effort], [0, 'high']);
  assert.match(readFileSync(path.join(world.home, 'run', world.chat(chatId).runId!, 'log.jsonl'), 'utf8'), /./);
  assert.deepEqual(world.of(chatId, 'words').filter(({ body }) => body.who === 'person').length, 2);
});

test('a project that climbs begins a chat with little where nobody chose an effort; it is off for a new person', async (t) => {
  const world = await openWorld(t, {});
  const startOf = async () => (await world.core.services.agents.startFor('scripted', 'p')).options;
  assert.equal(world.core.settings.of('p').climbs, false);
  world.store.settings.set('all', 'start:scripted', { model: 'big' });
  await until('its models', async () => (await world.core.services.agents.list('p', ['scripted'])).agents[0]!.models.length > 0);
  assert.deepEqual([(await startOf()).effort, (await startOf()).climbs], [null, undefined]);
  world.core.settings.change('p', { climbs: true });
  assert.deepEqual([(await startOf()).effort, (await startOf()).climbs], ['low', ['low', 'high']]);
  world.store.settings.set('all', 'start:scripted', { model: 'big', effort: 'high' });
  assert.deepEqual([(await startOf()).effort, (await startOf()).climbs], ['high', undefined], 'somebody chose');
});
