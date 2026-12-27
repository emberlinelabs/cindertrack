import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scriptedAdapter, type Script } from '../../adapters/testkit/scripted.ts';
import type { LastingRule } from '../../adapters/contract.ts';
import { openWorld, until } from '../chats/tests/world.ts';
import { rulesOn } from '../rules.ts';
import { trustOn } from '../trust.ts';

const choices = [
  { id: 'once', allows: true, lasts: 'once' }, { id: 'chat', allows: true, lasts: 'chat', rule: 'run npm start' }, { id: 'project', allows: true, lasts: 'project', rule: 'run npm start' },
  { id: 'always', allows: true, lasts: 'always', rule: 'run npm start' }, { id: 'no', allows: false, lasts: 'once' },
] as const;
const script: Script = {
  go: [
    { type: 'turn-began', turnId: 't{n}' }, { step: 'person' },
    { type: 'ask', askId: 'a{n}', ask: { kind: 'permission', act: { kind: 'run', command: 'npm start' }, fields: [], choices: [...choices] } },
    { step: 'await', command: 'answer' }, { type: 'turn-over', turnId: 't{n}', how: 'done' },
  ],
};

test('what was allowed from then on is listed once, and taken back with all answers that said the same', async (t) => {
  const world = await openWorld(t, script);
  const { store, act } = world;
  const forgotten: LastingRule[] = [];
  const adapter = { ...scriptedAdapter(), forget: async (rule: LastingRule) => forgotten.push(rule) > 0 };
  const rules = rulesOn({ store, adapterOf: async () => adapter, environment: () => ({}), judge: { overrules: () => false }, now: () => 7, news: () => {} });
  const answer = async (chatId: string, turn: number, choiceId: string) => {
    const { askId } = await until('a question', () => store.asks.listOpen().find((one) => one.chatId === chatId));
    await act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId } });
    await world.turns(chatId, turn);
    return askId;
  };
  const one = await world.begin('go');
  await answer(one, 1, 'project');
  await world.send(one, 'go');
  await answer(one, 2, 'once');
  const two = await world.begin('go');
  const second = await answer(two, 1, 'project');
  await world.send(two, 'go');
  const forChat = await answer(two, 2, 'chat');

  const { body } = await rules.routes[0]!.run({ query: new URLSearchParams() } as never, {} as never) as { body: { rules: { rule: string; lasts: string; canUndo: boolean }[] } };
  assert.deepEqual(body.rules.map(({ rule, lasts, canUndo }) => [rule, lasts, canUndo]), [['run npm start', 'project', true]]);

  await rules.undo(two, second);
  await rules.undo(two, second);
  assert.deepEqual(forgotten.map(({ rule, lasts, folder }) => [rule, lasts, folder]), [['run npm start', 'project', world.work]]);
  assert.deepEqual(store.asks.rules().map(({ askId }) => askId), [forChat], 'the first chat gave the same one');
  assert.deepEqual(world.of(one, 'ask').map(({ body: { undone } }) => undone), [true, undefined]);
  assert.ok([one, two].every((id) => world.chat(id).runStale || world.chat(id).runOver), 'who has read it goes on in a new process');

  await rules.undo(two, forChat);
  assert.equal(forgotten.length, 1, 'one for a chat stands in no file');
  assert.deepEqual(store.asks.rules(), []);
});

test('a rule that we keep holds in every chat of the project, and is taken back in all of them at once', async (t) => {
  const kept = { id: 'kept:x', allows: true, lasts: 'project', rule: 'mkdir a && echo b >> c' } as const;
  const world = await openWorld(t, { go: script.go!.map((step) => ('type' in step && step.type === 'ask' ? { ...step, ask: { ...step.ask, choices: [...choices, kept] } } : step)) as never });
  const { store, act } = world;
  // This agent cannot forget a rule of its own; it never had one.
  const rules = rulesOn({ store, adapterOf: async () => scriptedAdapter(), environment: () => ({}), judge: { overrules: () => false }, now: () => 7, news: () => {} });
  const trust = trustOn({ store, grounds: { has: () => true, temporary: [] } as never, environment: () => ({}), ownPlaces: () => [], news() {} });
  const chats = [await world.begin('go'), await world.begin('go')];
  const asks: string[] = [];
  for (const chatId of chats) {
    const { askId } = await until('a question', () => store.asks.listOpen().find((one) => one.chatId === chatId));
    asks.push(askId);
    await act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId: kept.id } });
    await world.turns(chatId, 1);
  }
  const { projectId, adapter } = store.chats.get(chats[0]!)!;
  assert.deepEqual([...new Set(trust.forAgent(projectId, adapter))], [kept.id]);
  assert.deepEqual(trust.forAgent(projectId, 'another'), []);
  const { body } = await rules.routes[0]!.run({ query: new URLSearchParams() } as never, {} as never) as { body: { rules: { rule: string; canUndo: boolean }[] } };
  assert.deepEqual(body.rules.map(({ rule, canUndo }) => [rule, canUndo]), [[kept.rule, true]]);
  await rules.undo(chats[0]!, asks[0]!);
  assert.deepEqual([store.asks.rules(), trust.forAgent(projectId, adapter)], [[], []]);
});

test('a rule only the agent itself can take back stays, and that is said', async (t) => {
  const world = await openWorld(t, script);
  const chatId = await world.begin('go');
  const { askId } = await until('a question', () => world.store.asks.listOpen()[0]);
  await world.act({ type: 'answer', chatId, askId, answer: { kind: 'choice', choiceId: 'always' } });
  await world.turns(chatId, 1);
  await assert.rejects(world.act({ type: 'rule-undo', chatId, askId }), { code: 'cannot' });
  assert.equal(world.store.asks.rules().length, 1);
});
