import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deskWorld } from '../../agent-tools/tests/help.ts';
import { judgeOf } from '../judge.ts';

test('a goal that went on with its agent’s own recommendation does not land by itself, until the person has settled it', async (t) => {
  const { store, settings, goals, call, openGoal, passes, makes } = deskWorld(t, { goOnAfter: 60, tests: 'true' });
  settings.change('p', { landing: { ...settings.of('p').landing, alone: { read: false, lines: 100, files: 10, never: [] } } });
  const judge = judgeOf({ store, settings, goals, now: Date.now });
  await openGoal();
  const { id } = goals.lines()[0]!;
  makes('b.txt', 'new\n');
  const toReady = async () => {
    await call('goal_prove', { kind: 'tests', command: 'true' });
    assert.ok((await call('goal_ready')).ok);
  };
  const says = async () => judge.now(id, (await goals.see(id))!, async () => null);

  await call('goal_ask', { question: 'Up or down?', options: ['Up', 'Down'], recommend: 1, easyToChange: true });
  passes(60 * 60_000);
  await toReady();
  assert.equal((await goals.page(id)).decided?.length, 1);
  assert.equal(await says(), 'decided');
  // The same answer, now from the person: nothing is undecided any more.
  await goals.decideAnew(id, (await goals.page(id)).decided![0]!.id, 'Down');
  assert.equal(await says(), true);
});

test('nor does one that began by itself because nobody answered its card', async (t) => {
  const { store, settings, goals, call, passes, makes } = deskWorld(t, { tests: 'true' });
  settings.change('p', { landing: { ...settings.of('p').landing, alone: { read: false, lines: 100, files: 10, never: [] } } });
  const opened = call('goal_open', { title: 'Discount', wish: 'Add it', before: { questions: [{ question: 'Which currency?', options: ['Euro', 'That of the cart'], recommend: 1 }] } });
  while (store.asks.listOpen().length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  passes(10 * 60_000);
  await opened;
  makes('b.txt', 'new\n');
  await call('goal_prove', { kind: 'tests', command: 'true' });
  assert.ok((await call('goal_ready')).ok);
  const { id } = goals.lines()[0]!;
  assert.equal(await judgeOf({ store, settings, goals, now: Date.now }).now(id, (await goals.see(id))!, async () => null), 'decided');
});
