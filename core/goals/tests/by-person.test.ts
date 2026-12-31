// A goal the person sets with a message: in a new chat, and in one that rests.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Way } from '../../../protocol/goals.ts';
import { newId } from '../../../protocol/ids.ts';
import type { Workflow } from '../../../protocol/workflows.ts';
import { fill, message, openWorld, options, until, type World } from '../../chats/tests/world.ts';
import { crewWorld } from '../../crew/tests/world.ts';

const refused = (code: string) => (error: Error & { code?: string }) => error.code === code;
const plain = { level: 'plain' } as const satisfies Partial<Way>;
const goalsOf = (w: World, chatId: string) => w.core.goals.lines().filter(({ leadChatId }) => leadChatId === chatId);
const levelOf = (w: World, chatId: string) => w.core.settings.ofChat(chatId, 'p').level;
const toolsOf = (w: World, chatId: string) => (w.startOf(chatId).offers ?? []).map(({ name }) => name);

test('a new chat begins with the goal, at the level that asks for tests, and no other chat changes', async (t) => {
  const w = await openWorld(t, {});
  w.core.settings.change('all', plain);
  const other = await w.begin('only a talk');
  const chatId = await w.begin('Make the list open in under a second', { goal: true });
  await w.turns(chatId, 1);
  const [goal, ...more] = goalsOf(w, chatId);
  assert.deepEqual([goal!.title, more.length, levelOf(w, chatId)], ['Make the list open in under a second', 0, 'saver']);
  assert.ok(toolsOf(w, chatId).includes('goal_prove'));
  assert.match(w.startOf(chatId).preface!, /A goal is open: "Make the list open in under a second"/);
  await w.turns(other, 1);
  assert.deepEqual([goalsOf(w, other).length, levelOf(w, other), w.core.settings.of('p').level], [0, 'plain', 'plain']);
});

test('a level that asks for more stays', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('Mend it', { goal: true, level: 'thorough' });
  assert.equal(levelOf(w, chatId), 'thorough');
});

test('in a chat that rests its next message is the goal, and its agent hears of it and gets the tools', async (t) => {
  const w = await openWorld(t, {});
  w.core.settings.change('all', plain);
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  assert.deepEqual(toolsOf(w, chatId).filter((name) => name.startsWith('goal_')), []);
  const send = { type: 'send', chatId, message: message('Mend the cart'), goal: true } as const;
  // From two pages, and once more from a page that heard no answer.
  await Promise.all([w.act(send, 'phone', newId()), w.act(send, 'desk', newId())]);
  await w.act(send, 'phone', newId());
  await w.turns(chatId, 2);
  assert.deepEqual(goalsOf(w, chatId).map(({ id, title }) => [id, title]), [[send.message.id, 'Mend the cart']]);
  assert.deepEqual(w.said(chatId).filter((line) => line.startsWith('> ')), ['> hello', '> Mend the cart']);
  assert.equal(levelOf(w, chatId), 'saver');
  assert.ok(toolsOf(w, chatId).includes('goal_prove'));
  const { preface, prefaceTold } = w.startOf(chatId);
  assert.deepEqual([/A goal is open: "Mend the cart"/.test(preface!), prefaceTold], [true, false]);
  // One goal at a time, and the refused words are not sent as something else.
  await assert.rejects(w.act({ ...send, message: message('And another') }), refused('cannot'));
  assert.equal(w.said(chatId).includes('> And another'), false);
});

test('not while its agent works, nor in the chat of a subagent; nothing of the chat changes then', async (t) => {
  const w = await openWorld(t, { work: [{ type: 'turn-began', turnId: 't-{n}' }, { step: 'person' }, { step: 'await', command: 'stop' }] });
  w.core.settings.change('all', plain);
  const chatId = await w.begin('work');
  await until('the turn', () => w.chat(chatId).turnId);
  await assert.rejects(w.act({ type: 'send', chatId, message: message('Mend the cart'), goal: true }), refused('busy'));
  const child = newId();
  const { projectId, title, adapter, options, folder, branch, cutFrom, createdAt } = w.chat(chatId);
  w.store.chats.add({ id: child, projectId, title, adapter, options, folder, branch, cutFrom, createdAt, parentChatId: chatId });
  await assert.rejects(w.act({ type: 'send', chatId: child, message: message('Mend the cart'), goal: true }), refused('cannot'));
  assert.deepEqual([goalsOf(w, chatId).length, goalsOf(w, child).length, levelOf(w, chatId)], [0, 0, 'plain']);
});

const worksWith = (agent: Workflow['agent']): Workflow => ({ id: 'w', name: 'Mine', uses: [], ...(agent && { agent }), steps: [{ kind: 'land', id: 'z', how: null }] });

test('a goal begins with the model and effort its workflow names, and a chat without a goal does not; neither is a habit of the person', async (t) => {
  const w = await openWorld(t, {});
  w.core.settings.change('all', { workflow: worksWith({ adapter: 'scripted', model: 'small', effort: 'high' }) });
  const now = (chatId: string) => { const { model, effort } = w.chat(chatId).options; return [model, effort]; };
  const talk = await w.begin('only a talk', { options: { ...options, model: 'big', effort: 'low' } });
  const chatId = await w.begin('Mend it', { goal: true, options: { ...options, model: 'big', effort: 'low' } });
  await Promise.all([w.turns(chatId, 1), w.turns(talk, 1)]);
  assert.deepEqual([now(chatId), now(talk)], [['small', 'high'], ['big', 'low']]);
  assert.deepEqual(w.of(chatId, 'said'), [], 'it began so, and nothing changed');
  // In a chat that is there already it changes with the goal.
  await w.act({ type: 'send', chatId: talk, message: message('Mend the cart'), goal: true });
  await w.turns(talk, 2);
  assert.deepEqual(now(talk), ['small', 'high']);
  assert.match(w.of(talk, 'said').at(-1)!.body.text, /those that the workflow of this goal names/);
  const [one, byKey] = [await w.begin('Mend it', { goal: true, compared: { id: 'c', name: 'Big' }, options: { ...options, model: 'big', effort: 'low' } }), await w.begin('hello', { options: { ...options, model: 'big', effort: 'low' } })];
  await Promise.all([w.turns(one, 1), w.turns(byKey, 1)]);
  await w.core.goals.open({ chatId: byKey, title: 'Two', wish: 'Two', byKey: 'ci' });
  assert.deepEqual([now(one), now(byKey)], [['big', 'low'], ['big', 'low']], 'what was chosen to be compared, or by a key, stays');
});

test('another agent takes the chat over before it is given the goal; one that is at work goes on and says so', async (t) => {
  const w = await openWorld(t, { work: [{ type: 'turn-began', turnId: 't-{n}' }, { step: 'person' }, { step: 'await', command: 'stop' }] }, { environment: () => process.env });
  const home = path.join(w.root, 'stand-in');
  mkdirSync(home);
  w.store.settings.set('all', 'own-agents', [{ name: 'other', label: 'Other', command: `env STAND_IN_HOME=${home} ${process.execPath} ${path.join(import.meta.dirname, '../../../adapters/acp/tests/stand-in-agent.ts')} own` }]);
  w.core.settings.change('all', { workflow: worksWith({ adapter: 'acp:other', model: null, effort: null }) });
  const fresh = await w.begin('Mend it', { goal: true });
  await w.turns(fresh, 1);
  assert.equal(w.chat(fresh).adapter, 'acp:other');
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  assert.equal(w.chat(chatId).adapter, 'scripted');
  await w.act({ type: 'send', chatId, message: message('Mend the cart'), goal: true });
  await w.turns(chatId, 2);
  assert.deepEqual([w.chat(chatId).adapter, goalsOf(w, chatId).length], ['acp:other', 1]);
  const busy = await w.begin('hello again');
  await w.turns(busy, 1);
  await w.core.goals.open({ chatId: busy, title: 'Own', wish: 'Its own idea' });
  assert.equal(w.chat(busy).adapter, 'scripted');
  assert.match(w.of(busy, 'said').at(-1)!.body.text, /names another agent/);
});

/** A chat at rest with a message that is a goal and still waits. */
async function waiting(t: TestContext) {
  const w = await openWorld(t, {});
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { id, ...words } = message('Mend the cart');
  await w.act({ type: 'send', chatId, message: { id, ...words, later: { at: Date.now() + 3_600_000 } }, goal: true });
  return { w, chatId, id };
}

test('words that are taken back before anybody got them leave no goal behind', async (t) => {
  const { w, chatId, id } = await waiting(t);
  await w.act({ type: 'queue-take-back', chatId, messageId: id });
  await w.act({ type: 'queue-take-back', chatId, messageId: id });
  assert.deepEqual(goalsOf(w, chatId).map(({ state }) => state), ['dropped']);
  await w.act({ type: 'send', chatId, message: message('Mend the cart'), goal: true });
  await w.turns(chatId, 2);
  assert.deepEqual(goalsOf(w, chatId).map(({ state }) => state).sort(), ['dropped', 'working']);
});

test('while its words wait the goal is what they say, whoever changes them, and they go as a message of their own', async (t) => {
  const { w, chatId, id } = await waiting(t);
  await w.act({ type: 'queue-change', chatId, messageId: id, text: 'Mend the basket\n\nand its lid' });
  const its = () => [w.store.goals.get(id)!.title, w.store.goals.get(id)!.wish];
  assert.deepEqual(its(), ['Mend the basket and its lid', 'Mend the basket\n\nand its lid']);
  await w.act({ type: 'queue-split', chatId, messageId: id, texts: ['Mend the basket', 'and its lid'], newId: newId() });
  assert.deepEqual(its(), ['Mend the basket', 'Mend the basket']);
  const other = w.line(chatId).queue[1]!.id;
  await assert.rejects(w.act({ type: 'queue-join', chatId, messageId: other }), refused('cannot'));
  await w.act({ type: 'queue-move', chatId, messageId: other, to: 0 });
  await assert.rejects(w.act({ type: 'queue-join', chatId, messageId: id }), refused('cannot'));
  await w.act({ type: 'queue-later', chatId, messageId: id, later: null });
  await w.turns(chatId, 2);
  assert.match(w.startOf(chatId).preface!, /A goal is open: "Mend the basket"/);
});

test('its level has no subagents: none that still works is cut off, and a chat keeps the folders it began with', async (t) => {
  const { w, lead, start, go } = await crewWorld(t);
  w.core.settings.change('all', { level: 'plain', delegation: { how: 'any', providers: [], atOnce: null } });
  const chatId = await lead();
  await start(chatId, { task: 'long', name: 'reader' });
  go('lead');
  await w.turns(chatId, 1);
  const send = { type: 'send', chatId, message: message('Mend the cart'), goal: true } as const;
  await assert.rejects(w.act(send), (error: Error) => refused('busy')(error) && /reader/.test(error.message));
  assert.deepEqual([goalsOf(w, chatId).length, levelOf(w, chatId)], [0, 'plain']);

  const copy = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: copy });
  const [had] = w.chat(copy).start!.moreFolders;
  await w.act({ ...send, chatId: copy, message: message('Mend the cart') });
  await until('its start', () => w.chat(copy).start?.preface?.includes('A goal is open'));
  assert.ok(w.chat(copy).start!.moreFolders.includes(had!));
  assert.equal(w.core.settings.helpersOf(copy, 'p').how, 'off');
});

test('two windows that begin the same chat make one goal: the second is refused, and its words with it', async (t) => {
  const w = await openWorld(t, {});
  const chatId = newId();
  const both = await Promise.allSettled(['Mend the cart', 'Mend the basket'].map((text) => w.begin(text, { chatId, goal: true })));
  assert.deepEqual(both.map(({ status }) => status), ['fulfilled', 'rejected']);
  await w.turns(chatId, 1);
  await assert.rejects(w.begin('Mend the lid', { chatId, goal: true }), refused('cannot'));
  assert.deepEqual([goalsOf(w, chatId).map(({ title }) => title), w.said(chatId).filter((line) => line.startsWith('> '))], [['Mend the cart'], ['> Mend the cart']]);
});

test('a goal that cannot be opened changes nothing of its chat', async (t) => {
  const w = await openWorld(t, {});
  w.core.settings.change('all', plain);
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { start } = w.chat(chatId);
  const mend = fill(w, ['goals']);
  await assert.rejects(w.act({ type: 'send', chatId, message: message('Mend the cart'), goal: true }));
  mend();
  assert.deepEqual([levelOf(w, chatId), w.chat(chatId).start, w.chat(chatId).runStale, w.line(chatId).queue], ['plain', start, false, []]);
});

test('what is set from a terminal goes by the same rule', async (t) => {
  const w = await openWorld(t, {});
  w.core.settings.change('all', plain);
  const { goalId } = await w.core.wish(w.work, 'Mend the cart');
  const chatId = w.core.goals.get(goalId).leadChatId;
  assert.equal(levelOf(w, chatId), 'saver');
});
