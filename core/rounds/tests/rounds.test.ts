import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { until } from '../../chats/tests/world.ts';
import { plans } from '../../goals/budget.ts';
import { Refusal } from '../../refusal.ts';
import { newFolder } from '../../git/tests/repositories.ts';
import { freshFile } from '../../store/tests/help.ts';
import { messageFor } from '../words.ts';
import { daily, hour, roundsWorld, withGit } from './help.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';
const day = 24 * hour;
const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const says = (full: string): AgentEvent => ({ type: 'words', itemId: 'w{n}', who: 'agent', full });
const failed: Step[] = [began, person, { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'x', text: 'No more bread' } }];
const refusedAs = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;

test('after five days away it runs once, late, and the next time is reckoned from now', async (t) => {
  const world = await roundsWorld(t);
  const id = await world.make({ begins: daily });
  const [first] = world.shown(id).next;
  await world.away(first! - world.clock.now() + 5 * day + hour);
  await world.over(id, 1);
  const [run, ...others] = world.runs(id);
  assert.deepEqual([others, run!.how, run!.why, run!.dueAt], [[], 'done', 'time', first! + 5 * day]);
  assert.ok(run!.beganAt! - run!.dueAt >= hour);
  assert.deepEqual(world.shown(id).next, [6, 7, 8].map((days) => first! + days * day));
  assert.deepEqual(world.said(run!.chatId!), ['> work', 'work']);
  assert.equal(world.shown(id).runs, 1);
});

test('with hardly any room on the disk nothing begins by itself: it waits, and goes once there is room', async (t) => {
  let isTight = true;
  const world = await roundsWorld(t, {}, { isTight: () => isTight });
  const id = await world.make({ begins: daily });
  const other = await world.make({ name: 'By hand' });
  await world.toNext(id);
  await until('it is due', () => world.runs(id)[0]?.state === 'due');
  world.core.rounds.runNow(other);
  await world.over(other, 1);
  assert.deepEqual([world.hows(other), world.runs(id).map(({ state }) => state)], [['done'], ['due']]);
  isTight = false;
  world.clock.jump(60_000);
  await world.over(id, 1);
  assert.deepEqual(world.hows(id), ['done']);
});

test('what a run found is the first line of its last words, and stays what it was; one that failed found nothing', async (t) => {
  const world = await roundsWorld(t, { work: [began, person, says('## **Two** links are dead\n\n- one\n- two'), over], more: [began, person, says('Something else'), over], fail: failed });
  const id = await world.make();
  world.core.rounds.runNow(id);
  await world.over(id, 1);
  const [run] = world.runs(id);
  assert.equal(run!.found, 'Two links are dead');
  await world.send(run!.chatId!, 'more');
  await world.turns(run!.chatId!, 2);
  assert.equal(world.runs(id)[0]!.found, 'Two links are dead', 'the person went on in that chat');
  const bad = await world.make({ prompt: 'fail' });
  world.core.rounds.runNow(bad);
  await world.over(bad, 1);
  assert.equal(world.runs(bad)[0]!.found, null);
});

test('a time that is too old is noted once as missed; one for a single date says so and is over', async (t) => {
  const world = await roundsWorld(t);
  const id = await world.make({ begins: daily, lateMinutes: 15 });
  const once = await world.make({ name: 'Only once', begins: { kind: 'once', at: new Date(world.clock.now() + hour).toISOString().slice(0, 16) }, lateMinutes: 60 });
  await world.away(world.shown(id).next[0]! - world.clock.now() + 3 * day + hour);
  await world.over(id, 1);
  await world.over(once, 1);
  assert.deepEqual([world.hows(id), world.hows(once), world.shown(once).isOver, world.shown(once).isOn], [['missed'], ['missed'], true, false]);
  assert.deepEqual(world.told.map(({ title }) => title), ['Only once']);
  assert.equal(world.store.chats.lines().length, 0);
  assert.throws(() => world.core.rounds.setOn(once, true), refusedAs('passed'));
  await world.core.rounds.change(once, { name: 'Another name' });
  assert.equal(world.shown(once).name, 'Another name');
});

test('off is off: nothing runs before a person switches it on, and what passed meanwhile is not caught up', async (t) => {
  const world = await roundsWorld(t);
  const id = await world.make({ begins: daily, isOn: false });
  assert.deepEqual([world.shown(id).next, world.shown(id).isOn], [[], false]);
  world.clock.jump(3 * day);
  world.core.rounds.setOn(id, true);
  const { next } = world.shown(id);
  assert.ok(next[0]! > world.clock.now() && next[0]! - world.clock.now() <= day);
  await world.core.rounds.change(id, { prompt: 'other', name: 'Other' });
  assert.deepEqual(world.shown(id).next, next, 'another prompt keeps the time');
  await world.core.rounds.change(id, { begins: { kind: 'clock', cron: '0 10 * * *' } });
  assert.notDeepEqual(world.shown(id).next, next);
  world.core.rounds.setOn(id, false);
  assert.deepEqual([world.shown(id).next, world.shown(id).paused?.why], [[], 'person']);
  world.core.rounds.runNow(id);
  await world.over(id, 1);
  assert.deepEqual([world.hows(id), world.shown(id).isOn], [['done'], false], '"run now" works while it is off and does not switch it on');
  world.core.rounds.remove(id);
  assert.deepEqual([world.core.rounds.lines(), world.store.chats.lines().length], [[], 1], 'its chats stay');
});

test('the one before is still at work: this time is skipped; a permission is refused after an hour and the run goes on without', async (t) => {
  const ask: AgentEvent = { type: 'ask', askId: 'a{n}', ask: { kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } };
  const world = await roundsWorld(t, { work: [began, person, ask, { step: 'await', command: 'answer' }, says('Without it'), over] });
  const id = await world.make({ begins: { kind: 'clock', cron: '0 * * * *' } });
  const told: unknown[] = [];
  world.core.services.onNews((topics) => { if (topics.includes('rounds')) told.push(world.shown(id).running?.isAsking); });
  await world.toNext(id);
  const chatId = await until('the chat', () => world.runs(id)[0]?.chatId);
  await until('the question', () => world.shown(id).running?.isAsking);
  await until('the news that it asks', () => told.includes(true));
  world.clock.jump(world.shown(id).next[0]! - world.clock.now() - 30_000);
  assert.throws(() => world.core.rounds.runNow(id), refusedAs('busy'));
  assert.equal(world.store.asks.listOpen().length, 1, 'not before an hour');
  world.clock.jump(31_000);
  await until('the next time is skipped', () => world.hows(id).includes('busy'));
  world.clock.jump(hour);
  await until('the end', () => world.runs(id).some(({ how }) => how === 'done'));
  const run = world.runs(id).find(({ how }) => how === 'done')!;
  assert.deepEqual([run.refused, run.chatId], [1, chatId]);
  const [asked] = world.of(chatId, 'ask');
  assert.deepEqual([asked!.body.answer?.kind === 'choice' && asked!.body.answer.choiceId, asked!.body.by], ['no', 'CinderTrack']);
  assert.match(world.of(chatId, 'said')[0]!.body.text, /Nobody answered/);
});

test('three failures in a row switch it off and say so once; a folder that is gone is one, and its chat is none', async (t) => {
  const world = await roundsWorld(t, { work: failed });
  const id = await world.make({ begins: daily });
  await world.toNext(id);
  await world.over(id, 1);
  assert.deepEqual([world.runs(id)[0]!.note, world.runs(id)[0]!.again, world.shown(id).isOn], ['No more bread', true, true]);
  renameSync(world.work, `${world.work}-away`);
  for (const count of [2, 3]) {
    await world.toNext(id);
    await world.over(id, count);
  }
  const { isOn, paused, last, next } = world.shown(id);
  assert.deepEqual([isOn, paused?.why, last?.chatId, next], [false, 'failed', null, []]);
  assert.match(last!.note!, /folder of the project is gone/);
  assert.deepEqual(world.told.map(({ title, body }) => [title, /three times/.test(body)]), [['Standup', true]]);
  renameSync(`${world.work}-away`, world.work);
  world.core.rounds.setOn(id, true);
  await world.toNext(id);
  await world.over(id, 4);
  assert.equal(world.shown(id).isOn, true, 'it counts anew');
});

test('the cap holds for one run: it is stopped after its act, says so, and the next one has all of it again', async (t) => {
  plans.scripted = { meter: 'none', week: 1000, models: {} };
  t.after(() => void delete plans.scripted);
  const used: AgentEvent = { type: 'used', input: 60, cacheRead: 0, cacheWritten: 0, output: 0 };
  const world = await roundsWorld(t, { work: [began, person, used, { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'running' }, used, { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'ok' }, { step: 'await', command: 'stop' }, { type: 'turn-over', turnId: 't{n}', how: 'stopped' }], small: [began, person, used, over] });
  const id = await world.make({ cap: 0.1 });
  for (const count of [1, 2]) {
    world.core.rounds.runNow(id);
    await world.over(id, count);
    const [run] = world.runs(id);
    assert.deepEqual([run!.how, run!.used.share, run!.used.tokens], ['capped', 0.12, 0]);
    assert.match(world.of(run!.chatId!, 'said')[0]!.body.text, /its cap of 10%/);
  }
  assert.equal(world.told.length, 2);
  await world.core.rounds.change(id, { prompt: 'small' });
  world.core.rounds.runNow(id);
  await world.over(id, 3);
  assert.deepEqual([world.runs(id)[0]!.how, world.shown(id).runs, world.shown(id).used.share], ['done', 3, 0.3]);
});

test('a quiet run that says nothing rings nothing, is not unread and goes from the list; one with a word is told', async (t) => {
  const told = (prompt: string) => messageFor({ prompt, isQuiet: true, notFetched: null, event: null, goal: null });
  const world = await roundsWorld(t, {
    [told('look')]: [began, person, says('I look'), { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'x' }, state: 'ok' }, over],
    [told('find')]: [began, person, says('The disk is full'), over],
  });
  const id = await world.make({ prompt: 'look', quiet: true });
  world.core.rounds.runNow(id);
  await world.over(id, 1);
  const [quiet] = world.runs(id);
  const chat = world.chat(quiet!.chatId!);
  assert.deepEqual([quiet!.how, chat.unread, chat.archivedAt !== null, world.told], ['quiet', false, true, []]);

  world.core.rounds.runNow(id);
  const other = await until('the chat', () => world.runs(id)[0]!.chatId);
  world.seen.add(other);
  await world.over(id, 2);
  assert.equal(world.chat(other).archivedAt, null, 'somebody has it before them');

  await world.core.rounds.change(id, { prompt: 'find' });
  world.core.rounds.runNow(id);
  await world.over(id, 3);
  const [loud] = world.runs(id);
  assert.deepEqual([loud!.how, world.chat(loud!.chatId!).unread, world.told.map(({ chatId }) => chatId)], ['done', true, [loud!.chatId]]);
});

test('nothing is added to a command of the agent, and what came from outside stands in a frame', () => {
  const plain = { isQuiet: true, notFetched: null, event: null, goal: null };
  assert.equal(messageFor({ ...plain, prompt: '/review now' }), '/review now');
  assert.match(messageFor({ ...plain, prompt: 'Look' }), /^Look\n\n.*without any words/);
});

test('the check before it: a no costs nothing and is told with its words, a yes lets it run', async (t) => {
  const world = await roundsWorld(t);
  const id = await world.make({ checkFirst: 'test -e go || { echo "nothing new"; exit 1; }' });
  world.core.rounds.runNow(id);
  await world.over(id, 1);
  assert.deepEqual([world.runs(id)[0]!.how, world.runs(id)[0]!.note, world.store.chats.lines().length, world.shown(id).runs], ['no-need', 'nothing new', 0, 0]);
  writeFileSync(path.join(world.work, 'go'), '');
  world.core.rounds.runNow(id);
  await world.over(id, 2);
  assert.equal(world.runs(id)[0]!.how, 'done');
});

test('the same chat goes on, until it was put away',async (t) => {
  const world = await roundsWorld(t);
  const id = await world.make({ opens: { kind: 'same' } });
  for (const count of [1, 2]) {
    world.core.rounds.runNow(id);
    await world.over(id, count);
  }
  const [second, first] = world.runs(id);
  assert.equal(second!.chatId, first!.chatId);
  assert.equal(world.of(first!.chatId!, 'turn').length, 2);
  await world.act({ type: 'archive', chatId: first!.chatId!, archived: true });
  world.core.rounds.runNow(id);
  await world.over(id, 3);
  assert.notEqual(world.runs(id)[0]!.chatId, first!.chatId);
});

test('in a chat whose messages Stop holds it does not run: they wait for the person, and it runs again once they are gone', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const world = await roundsWorld(t, { slow: [began, person, { step: 'go', file: go }, over] });
  const id = await world.make({ opens: { kind: 'same' } });
  world.core.rounds.runNow(id);
  await world.over(id, 1);
  const chatId = world.runs(id)[0]!.chatId!;
  await world.send(chatId, 'slow');
  await until('at work', () => world.line(chatId).state === 'working');
  await world.send(chatId, 'delete the old backups', 'held');
  await world.act({ type: 'stop', chatId });
  await until('stopped', () => world.line(chatId).state !== 'working');

  world.core.rounds.runNow(id);
  await world.over(id, 2);
  const [second] = world.runs(id);
  assert.deepEqual([second!.how, second!.beganAt], ['asks', null]);
  assert.match(second!.note!, /you pressed Stop/);
  assert.deepEqual([world.line(chatId).queue.map((one) => one.id), world.line(chatId).queueHeld], [['held'], true]);
  assert.ok(!world.said(chatId).includes('> delete the old backups'));

  await world.act({ type: 'queue-take-back', chatId, messageId: 'held' });
  world.core.rounds.runNow(id);
  await world.over(id, 3);
  assert.equal(world.hows(id)[0], 'done');
});

test('a folder of its own is cut from the newest code, and goes again when nothing was changed in it', async (t) => {
  const world = await roundsWorld(t, { change: [began, person, { step: 'process', command: ['sh', '-c', 'echo new > new.txt'] }, over] });
  const git = withGit(world.work);
  const id = await world.make({ ownFolder: true });
  world.core.rounds.runNow(id);
  const folder = await until('the folder', () => world.runs(id)[0]!.chatId && world.chat(world.runs(id)[0]!.chatId!).folder);
  assert.notEqual(folder, world.work);
  await world.over(id, 1);
  await until('it goes', () => !existsSync(folder));
  await until('the chat stands in the project', () => world.chat(world.runs(id)[0]!.chatId!).folder === world.work);
  assert.equal(git('branch', '--format=%(refname:short)'), 'main');

  await world.core.rounds.change(id, { prompt: 'change' });
  world.core.rounds.runNow(id);
  await world.over(id, 2);
  const kept = world.chat(world.runs(id)[0]!.chatId!).folder;
  await until('the file', () => existsSync(path.join(kept, 'new.txt')));

  // The server is a commit further, and the person has not fetched it.
  const server = `${world.root}/server.git`;
  git('clone', '-q', '--bare', '.', server);
  git('remote', 'add', 'origin', server);
  git('commit', '-q', '--allow-empty', '-m', 'from elsewhere');
  git('push', '-q', 'origin', 'main');
  git('reset', '-q', '--hard', 'HEAD~1');
  world.core.rounds.runNow(id);
  await world.over(id, 3);
  const { folder: newest } = world.chat(world.runs(id)[0]!.chatId!);
  assert.equal(execFileSync('git', ['-C', newest, 'log', '-1', '--format=%s'], { encoding: 'utf8' }), 'from elsewhere\n');
  git('remote', 'set-url', 'origin', `${server}-gone`);
  world.core.rounds.runNow(id);
  await world.over(id, 4);
  assert.match(world.said(world.runs(id)[0]!.chatId!)[0]!, /could not be fetched/);

  rmSync(path.join(world.work, '.git'), { recursive: true });
  world.core.rounds.runNow(id);
  await world.over(id, 5);
  assert.equal(world.runs(id)[0]!.how, 'failed', 'no repository, no folder of its own');
});

test('three at once over all schedules; the others wait and begin in order', async (t) => {
  const go = `${freshFile(t)}.go`;
  const world = await roundsWorld(t, { work: [began, person, { step: 'go', file: go }, over] });
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c', 'd']) ids.push(await world.make({ name }));
  for (const id of ids) world.core.rounds.runNow(id);
  await until('three run', () => ids.filter((id) => world.shown(id).running?.state === 'running').length === 3);
  assert.deepEqual([world.shown(ids[3]!).running?.state, world.shown(ids[3]!).last], ['due', null]);
  writeFileSync(go, '');
  await Promise.all(ids.map((id) => world.over(id, 1)));
  assert.deepEqual(ids.map((id) => world.hows(id)), ids.map(() => ['done']));
});

test('with several accounts it begins with the one that is set then, goes on with that of its chat, and waits for the plan of just that one', { skip: process.platform === 'win32' }, async (t) => {
  const world = await roundsWorld(t);
  const { settings, planReadings, chats } = world.store;
  settings.set('all', 'accounts:scripted', { own: null, more: [{ id: 'w', name: 'Work' }] });
  const set = (account: string) => settings.set('all', 'start:scripted', { account });
  const made = { model: null, effort: null, permission: 'ask', fast: false, account: 'w' } as const;
  const [anew, same] = [await world.make({ options: made, lateMinutes: 15 }), await world.make({ options: made, opens: { kind: 'same' }, lateMinutes: 15 })];
  const run = async (id: string, count: number) => { world.core.rounds.runNow(id); await world.over(id, count); return [world.hows(id)[0], chats.get(world.runs(id)[0]!.chatId ?? '')?.options.account]; };
  set('own');
  assert.deepEqual([await run(anew, 1), await run(same, 1)], [['done', 'own'], ['done', 'own']]);
  set('w');
  planReadings.add('scripted', [{ id: 'five_hour', share: 1, resetsAt: world.clock.now() + 2 * hour, blocked: true }], world.clock.now());
  assert.deepEqual(await run(anew, 2), ['done', 'w'], 'the plan of the other one is used up');
  assert.deepEqual(await run(same, 2), ['limit', undefined]);
});

test('the plan is used up: it waits for the reset when that is soon enough, else it is missed for that reason', async (t) => {
  const world = await roundsWorld(t);
  const block = (resetsAt: number) => world.store.planReadings.add('scripted', [{ id: 'five_hour', share: 1, resetsAt, blocked: true }], world.clock.now());
  const [soon, late] = [await world.make({ name: 'soon' }), await world.make({ name: 'late', lateMinutes: 15 })];
  block(world.clock.now() + 2 * hour);
  for (const id of [soon, late]) world.core.rounds.runNow(id);
  await world.over(late, 1);
  assert.deepEqual([world.hows(late), world.shown(soon).running?.state], [['limit'], 'due']);
  world.clock.jump(2 * hour);
  await world.over(soon, 1);
  assert.deepEqual(world.hows(soon), ['done']);
});

test('an agent proposes, and nothing holds before the person agrees', async (t) => {
  const world = await roundsWorld(t);
  const chatId = await world.begin('hello');
  await world.turns(chatId, 1);
  const call = async (input: object) => (await world.core.desk.call(chatId, 'schedule', input, new AbortController().signal))!;
  assert.match((await call({})).text, /no schedules/);
  assert.match((await call({ name: 'Look', prompt: 'work', cron: '* * * * *' })).text, /an hour/);
  assert.equal((await call({ name: 'Look', prompt: 'work', cron: '0 9 * * *' })).ok, true);
  const [proposed] = world.core.rounds.lines();
  const { id } = proposed!;
  assert.deepEqual([proposed!.isOn, proposed!.proposal?.chatId, world.told.length], [false, chatId, 1]);
  assert.throws(() => world.core.rounds.setOn(id, true), refusedAs('proposed'));
  assert.throws(() => world.core.rounds.runNow(id), refusedAs('proposed'));
  await world.core.rounds.decide(id, true);
  assert.deepEqual([world.shown(id).isOn, world.shown(id).proposal, world.shown(id).next.length], [true, null, 3]);

  assert.equal((await call({ id, prompt: 'worse' })).ok, true);
  assert.equal(world.shown(id).prompt, 'work');
  await world.core.rounds.decide(id, false);
  assert.deepEqual([world.shown(id).prompt, world.shown(id).proposal], ['work', null]);
  await call({ id, prompt: 'better' });
  const read = world.shown(id).proposal!.at;
  world.clock.jump(1000);
  await call({ id, prompt: 'best' });
  await assert.rejects(world.core.rounds.decide(id, true, read), refusedAs('replaced'), 'a yes to what was read is none to what came after it');
  assert.equal(world.shown(id).prompt, 'work');
  await world.core.rounds.decide(id, true, world.shown(id).proposal!.at);
  assert.deepEqual([world.shown(id).prompt, world.shown(id).isOn], ['best', true]);
  assert.match((await call({})).text, new RegExp(`${id} "Look": 0 9 \\* \\* \\*.*next`));
});
