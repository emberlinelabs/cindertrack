import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Action } from '../../../protocol/wire.ts';
import { openWorld } from '../../chats/tests/world.ts';
import type { World } from '../../chats/tests/world.ts';

async function opened(w: World) {
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { id } = await w.core.goals.open({ chatId, title: 'the goal', wish: 'Make it' });
  const line = () => w.core.goals.lines([id])[0]!;
  const words = () => w.said(chatId).filter((text) => text.startsWith('> ')).slice(1);
  return { chatId, id, line, words };
}

test('an answer counts for the question it was given to, and for no later one', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, id, line } = await opened(w);
  const mayRun = (command: string) => assert.rejects(w.core.goals.prove(id, { kind: 'measure', command }, chatId), { code: 'goal-asks' });
  await mayRun('echo harmless');
  const { id: questionId, options } = line().question!;
  const yes: Action = { type: 'goal-answer', goalId: id, questionId, text: options[0]! };
  await w.act(yes, 'phone', 'press 1');
  await mayRun('echo something else');
  assert.notEqual(line().question!.id, questionId);

  await w.act(yes, 'phone', 'press 1');
  await assert.rejects(w.act(yes, 'desktop', 'press 2'), (error: Error & { code: string }) => error.code === 'goal-moved' && error.message.includes('echo something else'));
  assert.deepEqual([w.store.settings.get('p', 'agreedCommands'), line().state], [['echo harmless'], 'needs-you']);
});

test('an act sent again, also to the next core, is done once and is no error', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, id, line, words } = await opened(w);
  w.core.goals.ask(id, { text: 'Red or blue?', options: ['Red', 'Blue'] }, chatId);
  const answer: Action = { type: 'goal-answer', goalId: id, questionId: line().question!.id, text: 'Red' };
  await Promise.all([w.act(answer, 'phone', 'a'), w.act(answer, 'phone', 'a')]);
  await w.turns(chatId, 2);
  await w.restart();
  await w.act(answer, 'phone', 'a');
  await w.act({ type: 'goal-drop', goalId: id }, 'phone', 'b');
  await w.act({ type: 'goal-drop', goalId: id }, 'phone', 'b');
  assert.deepEqual([words(), line().state], [['> Red'], 'dropped']);
  await assert.rejects(w.act({ type: 'goal-drop', goalId: id }, 'phone', 'c'), { code: 'goal-state' });
  await assert.rejects(w.act({ type: 'goal-drop', goalId: id }, 'phone', 'c'), { code: 'goal-state' }, 'what was refused is refused again');
});

test('sending back and asking for a reader count for the round the person saw', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, id, line, words } = await opened(w);
  const ready = async () => {
    await w.core.goals.prove(id, { kind: 'missing', text: 'no tests' }, chatId);
    assert.deepEqual(await w.core.goals.ready(id, chatId), { ok: true });
  };
  await ready();
  await w.act({ type: 'goal-send-back', goalId: id, round: 1, text: 'The header jumps' });
  await ready();
  for (const late of [{ type: 'goal-send-back', goalId: id, round: 1, text: 'The header jumps' }, { type: 'goal-check', goalId: id, round: 1, kind: 'read' }] as const)
    await assert.rejects(w.act(late), (error: Error & { code: string }) => error.code === 'goal-moved' && /round 2/.test(error.message));
  await w.turns(chatId, 2);
  assert.deepEqual([line().round, line().state, words()], [2, 'ready', ['> The header jumps']]);
  assert.equal(w.store.chats.lines().length, 1);
});

test('an answer does not let go what Stop holds in the chat of the goal, nor pass it by: it is refused, and the question stays', async (t) => {
  const w = await openWorld(t, {});
  const { chatId, id, line, words } = await opened(w);
  await w.core.goals.ask(id, { text: 'Which one?', options: ['This'] }, chatId);
  w.store.outbox.hold(chatId, 'person');
  w.store.outbox.add(chatId, { id: 'held', text: 'delete the old backups', files: [] }, 1);
  const yes = (): Action => ({ type: 'goal-answer', goalId: id, questionId: line().question!.id, text: 'This' });
  await assert.rejects(w.act(yes()), { code: 'held' });
  assert.deepEqual([line().state, w.line(chatId).queue.map((one) => one.id)], ['needs-you', ['held']]);
  await w.act({ type: 'queue-take-back', chatId, messageId: 'held' });
  await w.act(yes());
  await w.turns(chatId, 2);
  assert.deepEqual([line().state, words()], ['working', ['> This']]);
});

test('dropping a goal counts for the round the person saw', async (t) => {
  const w = await openWorld(t, {});
  const { id, line } = await opened(w);
  await assert.rejects(w.act({ type: 'goal-drop', goalId: id, round: line().round + 1 }), { code: 'goal-moved' });
  assert.equal(line().state, 'working');
  await w.act({ type: 'goal-drop', goalId: id, round: line().round });
  assert.equal(line().state, 'dropped');
});
