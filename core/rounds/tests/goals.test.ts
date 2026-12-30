import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { plans } from '../../goals/budget.ts';
import type { ScheduleWish } from '../../../protocol/rounds.ts';
import { roundsWorld, withGit } from './help.ts';

process.env.CINDERTRACK_TEST_ADAPTERS = '1';
const weekly = { kind: 'clock', cron: '0 9 * * 1' } as const;

/** A goal that has landed once, and a schedule that does it again. The agent says back what it is told; a test does the rest for it. */
async function goalWorld(t: TestContext, part: Partial<ScheduleWish> = {}) {
  const world = await roundsWorld(t);
  const git = withGit(world.work);
  const lead = await world.begin('hello');
  await world.turns(lead, 1);
  const goal = await world.core.goals.open({ chatId: lead, title: 'Fresh packages', wish: 'Bring the packages up to date' });
  world.core.goals.nothing(goal.id);
  const id = await world.make({ name: 'Weekly', prompt: '', begins: weekly, opens: { kind: 'goal', goalId: goal.id }, ...part });
  const round = async (count: number) => {
    world.core.rounds.runNow(id);
    await world.over(id, count);
    return world.runs(id)[0]!;
  };
  return Object.assign(world, { git, lead, goalId: goal.id, id, round, goal: () => world.core.goals.get(goal.id) });
}

test('each time opens a new round of the same goal in a new chat, with the wish, the last words and what is wanted', async (t) => {
  const world = await goalWorld(t);
  const run = await world.round(1);
  const { round, leadChatId, state } = world.goal();
  assert.deepEqual([round, leadChatId, run.goalRound, run.chatId !== world.lead], [2, run.chatId, 2, true]);
  const [sent] = world.of(run.chatId!, 'words');
  for (const words of [/round 2/, /Bring the packages up to date/, /ended with these words:\n\nhello/, /wanted: tests/]) assert.match(sent!.body.text, words);
  assert.deepEqual([run.how, run.changed, state], ['done', false, 'done'], 'a round without a change has nothing to look at');
  assert.deepEqual(run.files, { count: 0, list: [] });
});

test('two rounds in a row that changed nothing: it asks whether to go on, and switching it on again is the yes', async (t) => {
  const world = await goalWorld(t);
  await world.round(1);
  assert.equal(world.shown(world.id).isOn, true);
  await world.round(2);
  const { isOn, paused, next } = world.shown(world.id);
  assert.deepEqual([isOn, paused?.why, next], [false, 'no-change', []]);
  assert.match(world.told.at(-1)!.body, /Go on\?/);
  world.core.rounds.setOn(world.id, true);
  await world.round(3);
  assert.equal(world.shown(world.id).isOn, true, 'one more without a change is not two');
});

test('a round that waits for the person is not overtaken, and what they answer frees the next', async (t) => {
  const world = await goalWorld(t);
  world.core.rounds.runNow(world.id);
  const chatId = await until('the chat', () => world.runs(world.id)[0]!.chatId);
  writeFileSync(path.join(world.work, 'new.txt'), 'new\n');
  await world.over(world.id, 1);
  assert.deepEqual([world.runs(world.id)[0]!.how, world.runs(world.id)[0]!.changed, world.goal().state], ['waits', true, 'needs-you'], 'it ended without saying that it is ready');
  assert.deepEqual(world.runs(world.id)[0]!.files, { count: 1, list: [{ path: 'new.txt', added: 1, removed: 0 }] });

  await world.toNext(world.id);
  await world.over(world.id, 2);
  assert.deepEqual(world.hows(world.id), ['asks', 'waits']);
  assert.equal(world.goal().round, 2);

  world.core.goals.answer(world.goalId, 'Go on');
  await world.turns(chatId, 2);
  await world.core.goals.prove(world.goalId, { kind: 'missing', text: 'There are no tests' }, chatId);
  assert.equal((await world.core.goals.ready(world.goalId, chatId)).ok, true);
  await world.toNext(world.id);
  await world.over(world.id, 3);
  assert.equal(world.hows(world.id)[0], 'asks', 'ready means that somebody has to look');

  const { lands, apart } = (await world.core.goal(world.goalId))!;
  await world.act({ type: 'goal-land', goalId: world.goalId, seen: lands!.seen, also: apart.map(({ path: file, mark }) => ({ path: file, mark })), commits: 'app' });
  await until('it landed', () => world.goal().state === 'done');
  assert.equal(world.git('log', '-1', '--format=%s'), 'Fresh packages');
  const { landed } = world.core.stats.of({});
  assert.deepEqual([landed.rounds, landed.commits, landed.files, landed.added, landed.list[0]!.round], [1, 1, 1, 1, 2]);
  await world.toNext(world.id);
  await until('the next round', () => world.goal().round === 3);
  await world.over(world.id, 4);
});

test('the cap counts for a round and not for the goal', async (t) => {
  plans.scripted = { meter: 'none', week: 1000, models: {} };
  t.after(() => void delete plans.scripted);
  const world = await goalWorld(t, { cap: 0.1 });
  const use = (chatId: string, input: number) => {
    const { epoch, runnerSeq } = world.chat(chatId);
    const at = Date.now();
    const events = [{ type: 'turn-began', turnId: `x${runnerSeq}` }, { type: 'used', input, cacheRead: 0, cacheWritten: 0, output: 0 }, { type: 'turn-over', turnId: `x${runnerSeq}`, how: 'done' }] as const;
    world.store.foldEvents(chatId, epoch, events.map((event, index) => ({ seq: runnerSeq + index + 1, at: at + index, event })));
    return world.core.goals.heard(chatId, events[1]);
  };
  for (const round of [2, 3]) {
    const run = await world.round(round - 1);
    // As if its agent had gone on for a while.
    world.store.goals.change(world.goalId, { state: 'working', endedAt: null });
    await use(run.chatId!, 80);
    const goal = world.goal();
    assert.deepEqual([goal.round, goal.capShare, goal.usedShare, goal.state], [round, 0.1, 0.08, 'working'], 'what the round before used does not count');
    world.core.goals.nothing(world.goalId);
    if (!world.shown(world.id).isOn) world.core.rounds.setOn(world.id, true);
  }
});

test('it ends after so many rounds, or once the measure is met; a goal that was dropped ends it too', async (t) => {
  const world = await goalWorld(t, { until: { kind: 'rounds', count: 1 } });
  await world.round(1);
  assert.equal(world.shown(world.id).paused?.why, 'rounds-over');

  await world.core.rounds.change(world.id, { until: { kind: 'measure' } });
  world.core.rounds.setOn(world.id, true);
  world.core.rounds.runNow(world.id);
  const chatId = await until('the chat', () => world.runs(world.id)[0]!.chatId);
  world.store.proofs.add({ goalId: world.goalId, id: 'm', round: 3, kind: 'measure', text: '', ok: true, old: false, value: '3', target: '< 5', chatId, at: Date.now() });
  await world.over(world.id, 2);
  assert.equal(world.shown(world.id).paused?.why, 'reached');

  world.store.goals.change(world.goalId, { state: 'dropped' });
  world.core.rounds.setOn(world.id, true);
  await world.toNext(world.id);
  await world.over(world.id, 3);
  assert.equal(world.shown(world.id).paused?.why, 'no-goal');
});

test('the same chat goes on when that was chosen', async (t) => {
  const world = await goalWorld(t);
  await world.core.rounds.change(world.id, { opens: { kind: 'goal', goalId: world.goalId, sameChat: true } });
  const run = await world.round(1);
  assert.deepEqual([run.chatId, world.goal().round], [world.lead, 2]);
  assert.doesNotMatch(world.of(world.lead, 'words').at(-1)!.body.text, /last round ended/);
});
