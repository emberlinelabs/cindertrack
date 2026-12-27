import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import type { Permission } from '../../../protocol/commands.ts';
import type { Answer } from '../../../protocol/events.ts';
import { deskWorld } from '../../agent-tools/tests/help.ts';
import { openWorld, options, until, handClock } from '../../chats/tests/world.ts';

const wish = { title: 'Discount', wish: 'Add a discount' };
const question = { question: 'Which currency has the discount?', options: ['Euro', 'That of the cart'], recommend: 1 };
const before = { commands: ['npm test', 'npm run build', 'docker compose up'], questions: [question] };
const minutes = 60_000;

function cardWorld(t: TestContext, permission: Permission = 'ask') {
  const all = deskWorld(t);
  const { store, goals } = all;
  store.chats.change('maker', { options: { ...options, permission } });
  const open = () => store.asks.listOpen().filter(({ chatId }) => chatId === 'maker');
  const replies = (go: string, commands: string[] = [], currency?: string): Answer => ({ kind: 'replies', replies: { commands: { options: commands }, ...(currency && { q0: { options: [currency] } }), go: { options: [go] } } });
  return {
    ...all, open, replies,
    asked: () => until('the card', () => open()[0]),
    says: (given: Answer, askId = open()[0]!.askId) => goals.beginning.answer('maker', askId, given, 'phone'),
    goal: () => goals.lines()[0]!,
    allows: (command: string, folder?: string) => goals.beginning.allows('maker', { kind: 'run', command, ...(folder && { folder }) }),
  };
}

test('the card has all of it at once, and the tool comes back with the answer in words', async (t) => {
  const { call, asked, says, replies, goal } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before });
  const { ask } = await asked();
  assert.equal(ask.kind, 'question');
  if (ask.kind !== 'question') return;
  assert.deepEqual(ask.questions.map(({ id, options: its, suggests }) => [id, its.map(({ label }) => label), suggests]), [
    ['commands', before.commands, ['0', '1']],
    ['q0', question.options, ['1']],
    ['go', ['Begin like this', 'Do not begin'], undefined],
  ]);
  assert.equal(ask.from, 'app');
  says(replies('yes', ['0', '1'], '1'));
  const { ok, text } = await opened;
  assert.ok(ok);
  assert.match(text, /Allowed for this goal: npm test, npm run build\. Not allowed: docker compose up\. "Which currency has the discount\?": That of the cart\. Do the work/);
  assert.equal(goal().state, 'working');
});

test('what was allowed holds letter for letter, in the folder of the goal, as proof and as a permission, and ends with the goal', async (t) => {
  const { call, asked, says, replies, allows, goals, goal, folder, refused, store } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before: { commands: ['true', 'npm test'] } });
  await asked();
  says(replies('yes', ['0', '1']));
  await opened;
  assert.deepEqual([allows('npm test'), allows('npm test', folder), allows('npm test '), allows('npm test -- a'), allows('npm test', '/'), allows('npm tes')], [true, true, false, false, false, false]);
  assert.equal(goals.beginning.allows('maker', { kind: 'read', path: 'npm test' }), false);
  assert.match((await call('goal_prove', { kind: 'tests', command: 'true' })).text, /passed/);
  // The person has said something else since: a rule, or a mode in which nothing runs.
  refused.push('npm test');
  assert.equal(allows('npm test'), false);
  refused.length = 0;
  for (const permission of ['read', 'plan', 'fenced', 'free'] as const) {
    store.chats.change('maker', { options: { ...options, permission } });
    assert.equal(allows('npm test'), false, permission);
  }
  store.chats.change('maker', { options });
  assert.equal(allows('npm test'), true);
  await call('goal_ready');
  assert.equal(goal().state, 'ready');
  goals.sendBack(goal().id, 'Once more');
  assert.equal(allows('npm test'), true, 'the goal goes on');
  goals.drop(goal().id);
  assert.equal(allows('npm test'), false);
});

test('a command nobody allowed asks as before, and a helper has nothing of the yes', async (t) => {
  const { call, asked, says, replies, goals, goal, addChat } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before: { commands: ['true', 'false'] } });
  await asked();
  says(replies('yes', ['0']));
  await opened;
  addChat('helper', 'ask', 'maker');
  assert.equal(goals.beginning.allows('helper', { kind: 'run', command: 'true' }), false);
  goals.join(goal().id, 'helper', 'reader');
  assert.equal(goals.beginning.allows('helper', { kind: 'run', command: 'true' }), false);
  assert.match((await call('goal_prove', { kind: 'tests', command: 'false' })).text, /person was asked/);
});

test('no card where nothing would ask: behind a fence, without asking, or in a mode that only reads', async (t) => {
  for (const permission of ['free', 'fenced', 'read'] as const) {
    const { call, open } = cardWorld(t, permission);
    assert.match((await call('goal_open', { ...wish, before: { commands: ['npm test'] } })).text, /is open\. Do the work/);
    assert.deepEqual(open(), []);
    const other = cardWorld(t, permission);
    const opened = other.call('goal_open', { ...wish, before });
    const { ask } = await other.asked();
    assert.deepEqual(ask.kind === 'question' && ask.questions.map(({ id }) => id), ['q0', 'go']);
    other.says(other.replies('yes', [], '1'));
    await opened;
  }
});

test('"Do not begin" drops the goal and says so', async (t) => {
  const { call, asked, says, replies, goals } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before });
  await asked();
  says(replies('no', ['0']));
  const { ok, text } = await opened;
  assert.deepEqual([ok, /dropped/.test(text), /end your turn/i.test(text)], [false, true, true]);
  assert.equal(goals.lines()[0]!.state, 'dropped');
  assert.match((await call('goal_ready')).text, /dropped it/);
});

test('after ten minutes the recommendations count, no command is allowed, and it stands as decided without the person', async (t) => {
  const { call, asked, passes, allows, goals, goal } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before });
  await asked();
  passes(9 * minutes);
  assert.equal(goal().state, 'working');
  passes(minutes);
  const { ok, text } = await opened;
  assert.ok(ok);
  assert.match(text, /Go on with what you recommend.*Not allowed by that: npm test, npm run build, docker compose up/);
  assert.equal(allows('npm test'), false);
  const { decided } = await goals.page(goal().id);
  assert.deepEqual(decided!.map(({ question: what, answer }) => [what, answer]), [[question.question, 'That of the cart']]);
});

test('an answer after that still counts: another choice goes to the chat as a message, the same one costs nothing', async (t) => {
  for (const [currency, count] of [['0', 1], ['1', 0]] as const) {
    const { call, asked, passes, says, replies, allows, goals, goal, sent, store } = cardWorld(t);
    store.beginRun('maker', 'run');
    store.foldEvents('maker', 0, [{ seq: 1, at: 1, event: { type: 'turn-began', turnId: 't' } }]);
    const opened = call('goal_open', { ...wish, before });
    await asked();
    passes(10 * minutes);
    await opened;
    says(replies('yes', ['0'], currency));
    assert.equal(allows('npm test'), true);
    assert.equal(sent.length, count);
    if (count) assert.match(sent[0]!.text, /Discount.*Allowed for this goal: npm test\..*"Which currency has the discount\?": Euro\./s);
    assert.equal((await goals.page(goal().id)).decided, undefined);
  }
});

test('the agent gives the call up before the person answers: the card stays, and the answer comes as a message', async (t) => {
  const { call, asked, says, replies, sent, open } = cardWorld(t);
  const stop = new AbortController();
  const opened = call('goal_open', { ...wish, before }, 'maker', stop.signal);
  await asked();
  stop.abort();
  await opened;
  assert.equal(open().length, 1);
  says(replies('yes', ['0'], '0'));
  assert.match(sent[0]!.text, /"Which currency has the discount\?": Euro\./);
  assert.deepEqual([sent.length, open().length], [1, 0]);
});

test('called again while its card stands, the same card answers it; and what else the chat calls does not wait for it', async (t) => {
  const { call, asked, says, replies, open, goals } = cardWorld(t);
  const stop = new AbortController();
  const first = call('goal_open', { ...wish, before }, 'maker', stop.signal);
  await asked();
  stop.abort();
  await first;
  const second = call('goal_open', { ...wish, before });
  assert.equal((await call('goal_prove', { kind: 'missing', text: 'Nothing yet' })).ok, true);
  assert.deepEqual([open().length, goals.lines().length], [1, 1]);
  says(replies('yes', [], '1'));
  assert.match((await second).text, /That of the cart/);
});

test('a goal that is ready or over asks nothing any more', async (t) => {
  const { call, asked, passes, goals, goal, open } = cardWorld(t);
  const opened = call('goal_open', { ...wish, before });
  await asked();
  passes(10 * minutes);
  await opened;
  assert.equal(open().length, 1);
  goals.drop(goal().id);
  assert.equal(open().length, 0);
});

test('what does not fit is said in words, and nothing is opened', async (t) => {
  const { call, goals, says, asked, replies } = cardWorld(t);
  assert.match((await call('goal_open', { ...wish, before: { questions: [{ ...question, recommend: 2 }] } })).text, /Nothing was done.*recommend has to be the index/);
  assert.equal((await call('goal_open', { ...wish, before: { commands: Array(9).fill('x') } })).ok, false);
  assert.equal((await call('goal_open', { ...wish, before: 'nonsense' })).ok, false);
  assert.deepEqual(goals.lines(), []);
  // On the command line it is text.
  const opened = call('goal_open', { ...wish, before: JSON.stringify(before) });
  await asked();
  for (const wrong of [replies('yes', ['7']), replies('maybe'), { kind: 'plan', agreed: true } as const]) assert.throws(() => says(wrong), /no answer to that question/);
  says(replies('yes', [], '1'));
  assert.ok((await opened).ok);
});

/** The person is at the screen for a moment and answers what stands there. */
const script: Script = {
  go: [
    { type: 'turn-began', turnId: 't{n}' }, { step: 'person' },
    { step: 'tool', name: 'goal_open', input: { ...wish, before: { commands: ['npm test', 'npm run build', 'node a.js', 'npm run lint'], questions: [question] } } },
    ...['npm test', 'npm run build', 'node a.js', 'npm run lint'].flatMap((command, index) => [
      { type: 'ask' as const, askId: `ask-${index}`, ask: { kind: 'permission' as const, act: { kind: 'run' as const, command }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' as const }, { id: 'no', allows: false, lasts: 'once' as const }] } },
      { step: 'await' as const, command: 'answer' as const },
    ]),
    { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
};
const allYes: Answer = { kind: 'replies', replies: { commands: { options: ['0', '1', '2', '3'] }, q0: { options: ['1'] }, go: { options: ['yes'] } } };

test('one goal with four commands and one question: the person presses once; the core that is away meanwhile puts no second card', async (t) => {
  const world = await openWorld(t, script);
  const chatId = await world.begin('go');
  const card = await until('the card', () => world.store.asks.listOpen()[0]);
  assert.match(card.askId, /^app:before:/);
  await world.restart();
  assert.deepEqual(world.store.asks.listOpen().map(({ askId }) => askId), [card.askId]);
  await world.act({ type: 'answer', chatId, askId: card.askId, answer: allYes });
  await world.turns(chatId, 1);
  const asks = world.of(chatId, 'ask');
  assert.deepEqual(asks.map(({ body }) => [body.by, body.state]), [['phone', 'answered'], ...Array(4).fill(['CinderTrack', 'answered'])]);
  const [opened] = world.of(chatId, 'act');
  assert.match(opened!.body.output!.text!, /Allowed for this goal: npm test, npm run build, node a\.js, npm run lint/);
  assert.equal(world.of(chatId, 'words').length, 1, 'no message beside the answer of the tool');
});

test('answered before the runner of an earlier core asks again, or by time: the call has it all the same', async (t) => {
  const { clock, put, ring } = handClock();
  const world = await openWorld(t, script, { clock });
  const chatId = await world.begin('go');
  await until('the card', () => world.store.asks.listOpen()[0]);
  put(10 * minutes);
  await world.restart();
  ring();
  const [opened] = await until('the tool to come back', () => { const acts = world.of(chatId, 'act').filter(({ body }) => body.state !== 'running'); return acts.length > 0 ? acts : null; });
  assert.match(opened!.body.output!.text!, /Go on with what you recommend/);
  assert.equal(world.of(chatId, 'words').length, 1);
  // Nothing was allowed by that: each command asks.
  await until('a permission', () => world.store.asks.listOpen().some(({ ask }) => ask.kind === 'permission'));
});
