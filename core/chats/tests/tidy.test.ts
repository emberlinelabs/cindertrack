// Chats that nobody touched are put away by themselves, once the person chose that, and never one that is still wanted.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { newProject, put } from '../../git/tests/repositories.ts';
import { settledStore } from './tidy-help.ts';
import { openWorld } from './world.ts';

const day = 24 * 60 * 60_000;

async function begin(t: TestContext) {
  const its = settledStore(t);
  const { folder } = newProject({ 'a.txt': 'one\n' });
  its.store.projects.change('p', { path: folder });
  return { ...its, folder };
}

test('off at first; then only what nobody touched for so long goes, and it comes back by one press and stays', async (t) => {
  const { store, clock, tidy, add, away, back, told } = await begin(t);
  add('old', { changedAt: clock.now() - 8 * day });
  add('newer', { changedAt: clock.now() - 6 * day });
  await tidy.look();
  assert.deepEqual(away(), []);
  store.settings.set('all', 'tidy-after', '7');
  await tidy.look();
  assert.deepEqual([away(), told()], [['old'], ['old']]);
  back(true);
  assert.deepEqual([away(), told()], [[], []]);
  await tidy.look();
  assert.deepEqual(away(), [], 'who took it back has touched it');
  clock.pass(8 * day);
  await tidy.look();
  assert.deepEqual(away(), ['newer', 'old']);
  back(false);
  assert.deepEqual([away(), told()], [['newer', 'old'], []], 'to have seen it brings nothing back');
});

test('never one that is pinned, asks, works, sleeps, waits with words, leads an open goal, or belongs to another chat', async (t) => {
  const { store, clock, tidy, add, away } = await begin(t);
  store.settings.set('all', 'tidy-after', '7');
  const old = { changedAt: clock.now() - 30 * day };
  add('pinned', { ...old, pinned: true });
  add('works', { ...old, background: [{ id: 'b', kind: 'command', title: 'x', since: 1, canStop: true }] });
  add('sleeps', { ...old, sleepsUntil: clock.now() + day });
  add('woke a day ago', { ...old, sleepsUntil: clock.now() - day });
  add('awake', { ...old, sleepsUntil: clock.now() - 20 * day });
  add('draft', old);
  store.drafts.set('draft', { text: 'half a thought', files: [], at: 1 });
  add('queue', old);
  store.outbox.add('queue', { id: 'm', text: 'later', files: [] }, 1);
  add('goal', old);
  store.goals.add({ id: 'g', projectId: 'p', leadChatId: 'goal', title: 'G', wish: 'G', state: 'ready', round: 1, question: null, capShare: null, usedShare: null, land: { how: 'merge', into: null, after: null }, folder: '/x', branch: null, base: null, cutFrom: null, createdAt: 1, changedAt: 1, endedAt: null });
  add('helper', { ...old, parentChatId: 'pinned' });
  add('plain', old);
  await tidy.look();
  assert.deepEqual(away(), ['awake', 'plain']);
});

test('not with changes of its own that nobody committed; those of somebody else in the same folder do not keep it', async (t) => {
  const { store, clock, tidy, add, away, folder } = await begin(t);
  store.settings.set('all', 'tidy-after', '7');
  const old = { changedAt: clock.now() - 30 * day, folder };
  add('wrote', old);
  add('read', old);
  put(folder, 'a.txt', 'two\n');
  store.beginRun('wrote', 'run');
  store.foldEvents('wrote', 0, [{ seq: 1, at: clock.now() - 30 * day, event: { type: 'act', itemId: 'w', act: { kind: 'change', files: [{ path: `${folder}/a.txt`, how: 'edit' }] }, state: 'ok' } }]);
  store.chats.change('wrote', old);
  await tidy.look();
  assert.deepEqual(away(), ['read']);
});

test('whose goal came home goes once it has rested, when that is chosen; a request only after its merge', async (t) => {
  const { store, clock, tidy, add, away, requests } = await begin(t);
  store.settings.set('all', 'tidy-landed', true);
  const goal = (id: string, how: string, endedAt: number) => {
    add(id, { changedAt: endedAt - 1000 });
    store.goals.add({ id: `goal-${id}`, projectId: 'p', leadChatId: id, title: 'G', wish: 'G', state: 'done', round: 1, question: null, capShare: null, usedShare: null, land: { how: 'merge', into: null, after: null }, folder: `/${id}`, branch: `goal/${id}`, base: null, cutFrom: null, createdAt: 1, changedAt: 1, endedAt });
    store.settings.set(`goal-${id}`, 'landed', { how });
  };
  goal('landed', 'merge', clock.now() - day);
  goal('fresh', 'merge', clock.now() - 60_000);
  goal('asked', 'pull-request', clock.now() - day);
  goal('merged', 'pull-request', clock.now() - day);
  requests.set('goal/asked', 'open');
  requests.set('goal/merged', 'merged');
  goal('goes on', 'merge', clock.now() - day);
  store.chats.change('goes on', { changedAt: clock.now() - 2 * 3_600_000 });
  add('without', { changedAt: clock.now() - 90 * day });
  await tidy.look();
  assert.deepEqual(away(), ['landed', 'merged']);
});

test('a chat marked as unread is unread until it is seen, and to have done so counts as touched', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  await w.act({ type: 'seen', chatId });
  assert.equal(w.line(chatId).unread, false);
  const before = Date.now();
  await w.act({ type: 'unseen', chatId });
  assert.deepEqual([w.line(chatId).unread, w.chat(chatId).touchedAt! >= before], [true, true]);
  await w.restart();
  assert.equal(w.line(chatId).unread, true);
  await w.act({ type: 'seen', chatId }, 'phone', 'seen again');
  assert.equal(w.line(chatId).unread, false);
});
