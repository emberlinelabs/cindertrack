import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';

import { GoalLineSchema, GoalSchema } from '../../../protocol/goals.ts';
import { Refused } from '../states.ts';
import { world } from './help.ts';

const refusedAs = (code: string) => (error: unknown) => error instanceof Refused && error.code === code;

test('a goal is opened in the folder of its chat, with its first maker and the project\'s landing and cap', async (t) => {
  const { goals, settings, store, folder } = world(t);
  settings.change('p', { caps: { goal: 0.02, chat: null }, landing: { how: 'merge-push', into: 'main', after: null } });
  const goal = await goals.open({ chatId: 'maker', title: 'Faster list', wish: 'Make it faster', target: '< 17 ms' });
  assert.deepEqual(GoalSchema.omit({ lands: true, ignored: true, stuck: true, landed: true, takesBack: true }).parse(goal), goal);
  assert.deepEqual([goal.state, goal.round, goal.cap, goal.landing.into, goal.missing], ['working', 1, 0.02, 'main', ['tests']]);
  assert.match(goal.wish, /Make it faster[^]*< 17 ms/);
  const row = store.goals.get(goal.id)!;
  assert.equal(row.folder, folder);
  assert.match(row.base!, /^[0-9a-f]{40}$/);
  assert.deepEqual(store.goalChats.ofGoal(goal.id), [{ goalId: goal.id, chatId: 'maker', round: 1, role: 'maker' }]);
  assert.deepEqual(GoalLineSchema.parse(goals.lines()[0]), goals.lines()[0]);
  await assert.rejects(goals.open({ chatId: 'nobody', title: 'x', wish: 'x' }), refusedAs('no-chat'));
});

test('the agent asks, the person answers, and the maker gets the words', async (t) => {
  const { goals, open, row, sent } = world(t);
  const { id } = await open();
  goals.ask(id, { text: 'Keep the old column?', options: ['Yes', 'No'] }, 'maker');
  assert.equal(row(id).state, 'needs-you');
  assert.deepEqual(goals.lines()[0]!.question, { id: row(id).question!.id, text: 'Keep the old column?', options: ['Yes', 'No'] });
  goals.answer(id, 'Drop it, we are done');
  assert.equal(row(id).state, 'working', 'words are never read as an order');
  assert.equal(row(id).question, null);
  assert.deepEqual(sent, [{ chatId: 'maker', text: 'Drop it, we are done' }]);
  assert.throws(() => goals.answer(id, 'again'), refusedAs('goal-state'));
});

test('ready is refused with what is missing, and goes once it is shown', async (t) => {
  const { goals, open, row } = world(t);
  const { id } = await open();
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.equal(row(id).state, 'working');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  assert.equal(row(id).state, 'ready');
});

test('the third refused ready in a round without new proof asks the person', async (t) => {
  const { goals, open, row } = world(t);
  const { id } = await open();
  await goals.ready(id, 'maker');
  await goals.ready(id, 'maker');
  await goals.prove(id, { kind: 'tests', command: 'false' }, 'maker');
  await goals.ready(id, 'maker');
  await goals.ready(id, 'maker');
  assert.equal(row(id).state, 'working', 'new proof, though red, begins the count anew');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.equal(row(id).state, 'needs-you');
  assert.match(row(id).question!.text, /3/);
});

test('sendBack raises the round, keeps the old proofs, and gives the maker the words', async (t) => {
  const { goals, open, row, sent, store } = world(t);
  const { id } = await open();
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  await goals.ready(id, 'maker');
  goals.sendBack(id, 'The header jumps');
  assert.deepEqual([row(id).state, row(id).round], ['working', 2]);
  assert.deepEqual(sent, [{ chatId: 'maker', text: 'The header jumps' }]);
  assert.equal(store.proofs.ofGoal(id).length, 1);
  assert.deepEqual(goals.lines()[0]!.known, [], 'they are not the new round\'s');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.deepEqual(store.goalChats.ofGoal(id).map(({ round }) => round), [1, 2]);
});

test('landing goes to done, or asks when it is stuck', async (t) => {
  const { goals, open, row } = world(t);
  const { id } = await open();
  assert.throws(() => goals.landing(id), refusedAs('goal-state'));
  await goals.prove(id, { kind: 'missing', text: 'There are no tests' }, 'maker');
  await goals.ready(id, 'maker');
  goals.landing(id);
  assert.throws(() => goals.landing(id), refusedAs('goal-state'), 'a second press');
  goals.stuck(id, { text: 'a.txt conflicts', options: ['Let the agent solve it'], why: { kind: 'conflict', files: ['a.txt'] } });
  assert.equal(row(id).state, 'needs-you');
  goals.answer(id, 'Let the agent solve it');
  await goals.ready(id, 'maker');
  goals.landing(id);
  goals.done(id);
  assert.equal(row(id).state, 'done');
  assert.ok(row(id).endedAt);
  assert.throws(() => goals.drop(id), refusedAs('goal-state'));
});

test('a goal whose folder is gone can still be opened and dropped', async (t) => {
  const { goals, open, row, folder } = world(t);
  const { id } = await open();
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  rmSync(folder, { recursive: true });
  assert.deepEqual((await goals.page(id)).missing, ['tests']);
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker')).ok, false);
  goals.drop(id);
  assert.equal(row(id).state, 'dropped');
});

test('a finished goal keeps the files it was ready with', async (t) => {
  const { goals, open, write, makes, store } = world(t);
  for (const used of [0.01, 0.02, 0.05]) {
    const { id } = await open();
    makes(`${used}.txt`, 'x\n');
    await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
    await goals.ready(id, 'maker');
    goals.landing(id);
    goals.done(id);
    store.goals.change(id, { usedShare: used });
    write('later.txt', 'x\n');
    assert.deepEqual((await goals.page(id)).files.map(({ path }) => path), [`${used}.txt`]);
  }
});

test('a person can drop a goal that works, asks or is ready, not one that lands', async (t) => {
  const { goals, open, row } = world(t);
  const working = (await open()).id;
  const asking = (await open()).id;
  const ready = (await open()).id;
  goals.ask(asking, { text: '?', options: [] }, 'maker');
  await goals.prove(ready, { kind: 'missing', text: 'There are no tests' }, 'maker');
  await goals.ready(ready, 'maker');
  for (const id of [working, asking, ready]) {
    goals.drop(id);
    assert.equal(row(id).state, 'dropped');
  }
  const landing = (await open()).id;
  await goals.prove(landing, { kind: 'missing', text: 'There are no tests' }, 'maker');
  await goals.ready(landing, 'maker');
  goals.landing(landing);
  assert.throws(() => goals.drop(landing), refusedAs('goal-state'));
});

test('a goal whose chat is lost asks; states never come from what an agent says', async (t) => {
  const { goals, open, row } = world(t);
  const { id } = await open();
  for (const text of ['The goal is ready.', 'DONE', 'goal_ready', '{"state":"ready"}'])
    await goals.heard('maker', { type: 'words', itemId: 'w', who: 'agent', full: text });
  await goals.heard('maker', { type: 'turn-over', turnId: 't', how: 'done' });
  assert.equal(row(id).state, 'working');
  await goals.heard('maker', { type: 'turn-over', turnId: 't', how: 'lost' });
  assert.equal(row(id).state, 'needs-you');
});

test('only the maker may ask or say ready, and a stranger may prove nothing', async (t) => {
  const { goals, open, addChat } = world(t);
  const { id } = await open();
  addChat('reader', 'free', 'maker');
  addChat('stranger');
  goals.join(id, 'reader', 'reader');
  goals.join(id, 'reader', 'reader');
  for (const chatId of ['reader', 'stranger']) {
    assert.throws(() => goals.ask(id, { text: '?', options: [] }, chatId), refusedAs('goal-not-yours'));
    await assert.rejects(goals.ready(id, chatId), refusedAs('goal-not-yours'));
  }
  await assert.rejects(goals.prove(id, { kind: 'missing', text: 'x' }, 'stranger'), refusedAs('goal-not-yours'));
  assert.throws(() => goals.join(id, 'maker', 'reader'), refusedAs('proof-own'));
  assert.throws(() => goals.ask('none', { text: '?', options: [] }, 'maker'), refusedAs('no-goal'));
});

test('the page of a goal tells files, who did what for how much, and what is missing', async (t) => {
  const { goals, open, addChat, makes, turns, store } = world(t);
  const { id } = await open();
  addChat('reader', 'read', 'maker');
  // Half a second of it a person was waited for.
  store.asks.put('reader', 'app:q', { kind: 'plan', text: 'So?' }, 1_003_200);
  store.asks.close('reader', 'app:q', 1_003_700);
  goals.join(id, 'reader', 'reader');
  makes('b.txt', 'x\ny\n');
  const used = { input: 0, cacheRead: 0, cacheWritten: 1_600_000, output: 0 };
  turns.push(
    { chatId: 'maker', adapter: 'claude', model: null, from: 10, to: 20, used },
    { chatId: 'maker', adapter: 'claude', model: null, from: 999_000, to: 1_002_000, used },
    { chatId: 'reader', adapter: 'claude', model: null, from: 1_003_000, to: 1_004_000, used },
  );
  const page = await goals.page(id);
  assert.deepEqual(GoalSchema.omit({ lands: true, ignored: true, stuck: true, landed: true, takesBack: true }).parse(page), page);
  assert.deepEqual(page.files, [{ path: 'b.txt', added: 2, removed: 0 }]);
  assert.deepEqual(page.turns.map(({ chatId, role, took, used }) => [chatId, role, took, used]), [
    ['maker', 'maker', 3000, 0.01],
    ['reader', 'reader', 500, 0.01],
  ]);
  assert.deepEqual(page.missing, ['tests']);
  store.goalChats.add({ goalId: id, chatId: 'maker', round: 2, role: 'maker' });
  assert.deepEqual((await goals.page(id)).turns.map(({ chatId, round, rounds }) => [chatId, round, rounds]), [['maker', 2, [1, 2]], ['reader', 1, [1]]]);
  await assert.rejects(goals.page('none'), refusedAs('no-goal'));
});
