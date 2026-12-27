import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Way } from '../../../protocol/goals.ts';
import { orderIn } from '../../../protocol/orders.ts';
import { deskWorld } from '../../agent-tools/tests/help.ts';
import { handClock, openWorld, until } from '../../chats/tests/world.ts';
import { Refused } from '../states.ts';
import { goesOnFrom } from '../clock.ts';

const minutes = 60_000;
const easy = { question: 'Round up or down?', options: ['Up', 'Down'], recommend: 1, easyToChange: true };

/** A goal at work, whose agent may go on by itself after an hour. */
async function clockWorld(t: TestContext, goOnAfter: Way['goOnAfter'] = 60) {
  const all = deskWorld(t, { goOnAfter });
  await all.openGoal();
  const goal = () => all.goals.lines()[0]!;
  return { ...all, goal, ask: (more: object = {}) => all.call('goal_ask', { ...easy, ...more }), decided: async () => (await all.goals.page(goal().id)).decided };
}

test('after its time an easy question goes on with the recommendation: once, told to the agent, and kept with the goal', async (t) => {
  const { ask, goal, passes, sent, decided } = await clockWorld(t);
  assert.match((await ask()).text, /or word to go on with your own/);
  const { question } = goal();
  assert.equal(question!.recommends, 'Down');
  passes(59 * minutes);
  assert.deepEqual([goal().state, sent], ['needs-you', []]);
  passes(1 * minutes);
  passes(60 * minutes);
  assert.deepEqual([goal().state, goal().question, goal().decidedAlone], ['working', null, 1]);
  assert.deepEqual(sent.map(({ text }) => orderIn(text)), [{ key: 'decided', values: { choice: 'Down' } }]);
  assert.deepEqual((await decided())!.map(({ id, question: what, answer, options }) => [id, what, answer, options]), [[question!.id, 'Round up or down?', 'Down', ['Up', 'Down']]]);
});

test('without a recommendation, without the word that it is easy to change, or without the setting it waits for ever', async (t) => {
  for (const [more, after] of [[{ recommend: undefined }, 60], [{ easyToChange: undefined }, 60], [{ easyToChange: false }, 60], [{}, null]] as const) {
    const { ask, goal, passes, sent } = await clockWorld(t, after);
    assert.match((await ask(more)).text, /: the answer comes/);
    assert.equal(goal().question!.goesOnAt, undefined);
    passes(10_000 * minutes);
    assert.deepEqual([goal().state, sent], ['needs-you', []]);
  }
});

test('a new person has it off, and switched off meanwhile it holds no more', async (t) => {
  const { settings, ask, goal, passes } = await clockWorld(t);
  assert.equal(settings.of('another').goOnAfter, null);
  await ask();
  settings.change('p', { goOnAfter: null });
  passes(60 * minutes);
  assert.deepEqual([goal().state, goal().question!.goesOnAt], ['needs-you', undefined]);
});

test('"Wait for me" stops the clock for this question, and only for it', async (t) => {
  const { ask, goal, goals, passes } = await clockWorld(t);
  await ask();
  const { id, question } = goal();
  goals.wait(id, question!.id);
  passes(120 * minutes);
  assert.equal(goal().state, 'needs-you');
  assert.throws(() => goals.wait(id, 'another'), Refused);
  goals.answer(id, 'Up');
  await ask();
  passes(60 * minutes);
  assert.equal(goal().state, 'working');
});

test('an answer in the last moment wins and counts once; the clock of the question before does not touch the next', async (t) => {
  const { ask, goal, goals, passes, sent } = await clockWorld(t);
  await ask();
  passes(59 * minutes);
  goals.answer(goal().id, 'Up');
  await ask({ question: 'And negative ones?' });
  passes(2 * minutes);
  assert.deepEqual([goal().state, sent.map(({ text }) => text), goal().decidedAlone], ['needs-you', ['Up'], undefined]);
});

test('the clock begins with waking when the computer slept over the moment', async (t) => {
  const { ask, goal, goals, passes, clock } = await clockWorld(t);
  await ask();
  clock.now += 8 * 60 * minutes;
  goals.slept(clock.now);
  passes(59 * minutes);
  assert.equal(goal().state, 'needs-you');
  passes(2 * minutes);
  assert.equal(goal().state, 'working');
});

test('a question of the core itself never goes on by itself', async (t) => {
  const { call, goal, passes } = await clockWorld(t);
  for (let time = 0; time < 3; time++) await call('goal_ready');
  assert.deepEqual([goal().state, goal().question!.goesOnAt], ['needs-you', undefined]);
  passes(10_000 * minutes);
  assert.equal(goal().state, 'needs-you');
});

test('messages the person has stopped are not passed by, and a chat that was put away is not begun again', async (t) => {
  for (const stop of ['held', 'away']) {
    const { ask, goal, passes, store, held, sent } = await clockWorld(t);
    await ask();
    if (stop === 'held') held.push('maker');
    else store.chats.change('maker', { archivedAt: 1 });
    passes(60 * minutes);
    assert.deepEqual([goal().state, goal().question!.goesOnAt, sent], ['needs-you', undefined, []], stop);
  }
});

test('the moment stands in the question: a core that begins anew holds it', async (t) => {
  const { clock, put, ring } = handClock();
  const world = await openWorld(t, {
    go: [
      { type: 'turn-began', turnId: 't{n}' }, { step: 'person' },
      { step: 'tool', name: 'goal_open', input: { title: 'Round', wish: 'Round it' } },
      { step: 'tool', name: 'goal_ask', input: easy },
      { type: 'turn-over', turnId: 't{n}', how: 'done' },
    ],
  }, { clock });
  world.core.settings.change('p', { goOnAfter: 60 });
  const chatId = await world.begin('go');
  await world.turns(chatId, 1);
  const goal = () => world.core.goals.lines()[0]!;
  const { goesOnAt } = goal().question!;
  assert.ok(goesOnAt);
  await world.restart();
  assert.equal(goal().question!.goesOnAt, goesOnAt);
  put(61 * minutes);
  await until('the agent goes on', () => (ring(), goal().state === 'working'));
  await world.turns(chatId, 2);
  assert.match(world.said(chatId).at(-1)!, /own recommendation: Down/);
});

test('the wrong index is said, and nobody is asked', async (t) => {
  const { ask, goal } = await clockWorld(t);
  assert.equal((await ask({ recommend: 2 })).ok, false);
  assert.equal(goal().state, 'working');
});

test('another answer goes to the agent at work with question, old and new; the same one only settles it', async (t) => {
  const { ask, goal, goals, passes, sent, decided } = await clockWorld(t);
  await ask();
  passes(60 * minutes);
  const [one] = (await decided())!;
  await goals.decideAnew(goal().id, one!.id, 'Up');
  assert.deepEqual(orderIn(sent.at(-1)!.text), { key: 'decidedAnew', values: { question: 'Round up or down?', was: 'Down', answer: 'Up' } });
  assert.deepEqual([goal().state, goal().round, await decided()], ['working', 1, undefined]);
  await assert.rejects(goals.decideAnew(goal().id, one!.id, 'Up'), Refused);

  await ask();
  passes(60 * minutes);
  const count = sent.length;
  await goals.decideAnew(goal().id, (await decided())![0]!.id, 'Down');
  assert.deepEqual([sent.length, await decided()], [count, undefined]);
});

test('of a goal that is ready another answer makes a new round, and after its landing too', async (t) => {
  const { ask, goal, goals, passes, call, decided, sent } = await clockWorld(t);
  const toReady = async () => {
    await call('goal_prove', { kind: 'tests', command: 'true' });
    await call('goal_ready');
    assert.equal(goal().state, 'ready');
  };
  for (const question of ['One?', 'Two?']) {
    await ask({ question });
    passes(60 * minutes);
  }
  await toReady();
  await goals.decideAnew(goal().id, (await decided())![0]!.id, 'Up');
  assert.deepEqual([goal().state, goal().round, goal().decidedAlone], ['working', 2, 1]);
  await toReady();
  goals.landing(goal().id);
  await assert.rejects(goals.decideAnew(goal().id, (await decided())![0]!.id, 'Up'), Refused);
  goals.done(goal().id);
  await goals.decideAnew(goal().id, (await decided())![0]!.id, 'Up');
  assert.deepEqual([goal().state, goal().round, goal().decidedAlone], ['working', 3, undefined]);
  assert.match(sent.at(-1)!.text, /Two\?.*Up/s);
});

test('in the next morning is seven o’clock by this computer, also for who asks at six', () => {
  const at = (hour: number, day = 5) => new Date(2027, 0, day, hour, 0).getTime();
  assert.deepEqual([goesOnFrom(at(23), 'morning'), goesOnFrom(at(6), 'morning'), goesOnFrom(at(7), 'morning'), goesOnFrom(at(6), 10), goesOnFrom(at(6), null)], [at(7, 6), at(7), at(7, 6), at(6) + 10 * minutes, null]);
});
