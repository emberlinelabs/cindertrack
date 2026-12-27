import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import type { Answer } from '../../../protocol/events.ts';
import { ProofSchema } from '../../../protocol/goals.ts';
import { ChatLineSchema } from '../../../protocol/wire.ts';
import { dueBy, nextAlarm, warmAndLarge } from '../chats.ts';
import { openStore, type Change } from '../open.ts';
import { addChat, began, freshFile, freshStore, options, rows, tell } from './help.ts';

const message = (id: string, text = id) => ({ id, text, files: [] });

test('a line of the list holds the queue and the draft and fits its schema', (t) => {
  const store = freshStore(t);
  addChat(store, 'd', { parentChatId: 'c', createdAt: 5, branch: 'x' });
  store.outbox.add('c', message('m1'), 1);
  store.drafts.set('c', { text: 'half', files: [], at: 2 });
  const lines = store.chats.lines();
  assert.deepEqual(lines.map((line) => line.id), ['d', 'c'], 'the last changed first');
  for (const line of lines) assert.deepEqual(ChatLineSchema.parse(line), line);
  assert.deepEqual([lines[1]!.queue, lines[1]!.draft], [[message('m1')], { text: 'half', files: [], at: 2 }]);
  assert.deepEqual([lines[0]!.queue, lines[0]!.draft, lines[0]!.options], [[], null, options]);

  store.drafts.set('c', { text: '', files: [], at: 3 });
  assert.deepEqual(store.chats.lines(['c', 'nobody']).map(({ id, draft }) => [id, draft]), [['c', null]]);
});

test('the queue: once by id, in order, until it is on its way', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  assert.deepEqual(['a', 'b', 'c'].map((id) => outbox.add('c', message(id), 1)), [true, true, true]);
  assert.equal(outbox.add('c', message('a', 'again'), 2), false);
  const waiting = () => store.chats.lines()[0]!.queue.map((one) => one.text);

  assert.equal(outbox.move('c', 'c', 0), true);
  assert.deepEqual(waiting(), ['c', 'a', 'b']);
  outbox.move('c', 'c', 1);
  assert.equal(outbox.change('c', 'b', 'B', 1), true);
  assert.deepEqual(waiting(), ['a', 'c', 'B']);

  assert.deepEqual(outbox.next('c'), message('a'));
  outbox.give('c', 'a');
  assert.deepEqual([outbox.toTell('c').map(({ id }) => id), outbox.next('c')?.id], [['a'], 'c']);
  assert.deepEqual([outbox.change('c', 'a', 'x', 1), outbox.takeBack('c', 'a'), outbox.move('c', 'a', 1)], [false, false, false]);

  outbox.mark('c', 'a', 'gone');
  assert.deepEqual([outbox.toTell('c'), outbox.add('c', message('a'), 3)], [[], false]);
  assert.equal(outbox.takeBack('c', 'c'), true);
  assert.deepEqual(waiting(), ['B']);

  outbox.hold('c', true);
  assert.deepEqual([outbox.next('c'), store.chats.lines()[0]!.queueHeld], [null, true]);
  outbox.hold('c', false);
  assert.equal(outbox.next('c')?.id, 'b');
});

test('of two answers the first counts; it is kept until the agent has it', (t) => {
  const store = freshStore(t);
  tell(store, began(), { type: 'ask', askId: 'q1', ask: { kind: 'plan', text: 'So?' } });
  assert.deepEqual(store.asks.listOpen().map(({ chatId, askId, askedAt }) => [chatId, askId, askedAt]), [['c', 'q1', 2000]]);
  const heard: Change[] = [];
  store.onChange((change) => heard.push(change));

  const yes: Answer = { kind: 'plan', agreed: true };
  const first = store.asks.answer('c', 'q1', yes, 'phone', 10);
  assert.deepEqual([first.first, first.ask!.answer, first.ask!.by, first.ask!.answeredAt], [true, yes, 'phone', 10]);
  const second = store.asks.answer('c', 'q1', { kind: 'plan', agreed: false }, 'laptop', 11);
  assert.deepEqual(second, { ...first, first: false });
  assert.deepEqual(store.asks.answer('c', 'q9', yes, 'phone', 12), { first: false, ask: null });
  assert.deepEqual([heard.length, heard[0]!.rows[0]!.itemIds, store.chats.get('c')!.state], [1, ['ask:q1'], 'working']);

  assert.deepEqual(store.asks.toDeliver('c').map((ask) => ask.askId), ['q1']);
  tell(store, { type: 'ask-over', askId: 'q1', answer: { kind: 'plan', agreed: false } });
  assert.deepEqual(store.asks.toDeliver('c'), []);
  assert.deepEqual(store.asks.get('c', 'q1'), first.ask, 'what the agent says later does not take its place');
  const body = rows(store).at(-1)!.body;
  assert.deepEqual(body, { askId: 'q1', ask: { kind: 'plan', text: 'So?' }, answer: yes, state: 'answered', by: 'phone', answeredAt: 10 });
});

test('settings by scope; null takes one away', (t) => {
  const { settings } = freshStore(t);
  settings.set('all', 'way', { level: 'saver' });
  settings.set('p', 'way', false);
  assert.deepEqual([settings.get('all', 'way'), settings.get('p', 'way'), settings.get('p', 'x')], [{ level: 'saver' }, false, null]);
  settings.set('p', 'way', null);
  assert.equal(settings.get('p', 'way'), null);
});

test('plan readings: the newest of each meter, and the course since a time', (t) => {
  const { planReadings } = freshStore(t);
  const limit = (id: string, share: number) => ({ id, share, resetsAt: null, blocked: share === 1 });
  planReadings.add('x', [limit('week', 0.5), limit('5h', 1)], 10);
  planReadings.add('x', [limit('week', 0.4)], 20);
  planReadings.add('y', [limit('week', 0.9)], 30);
  assert.deepEqual(planReadings.newest('x'), [{ ...limit('5h', 1), at: 10 }, { ...limit('week', 0.4), at: 20 }]);
  assert.deepEqual(planReadings.since('x', 11), [{ ...limit('week', 0.4), at: 20 }]);
});

test('a device taken off takes its push subscriptions along', (t) => {
  const { devices, pushSubscriptions } = freshStore(t);
  const device = { id: 'd1', name: 'Phone', tokenHash: 'h1', pageKey: null, createdAt: 1, seenAt: 1 };
  devices.add(device);
  devices.add({ ...device, id: 'd2', tokenHash: 'h2' });
  devices.change('d1', { name: 'iPhone', seenAt: 5 });
  assert.deepEqual(devices.byTokenHash('h1'), { ...device, name: 'iPhone', seenAt: 5 });
  assert.deepEqual([devices.byTokenHash('h9'), devices.list().map(({ id }) => id)], [null, ['d1', 'd2']]);

  const keys = { p256dh: 'p', auth: 'a' };
  for (const [deviceId, endpoint] of [['d1', 'e1'], ['d2', 'e2'], ['d2', 'e3'], ['d2', 'e3']] as const) pushSubscriptions.add(deviceId, { endpoint, keys }, 1);
  assert.equal(pushSubscriptions.remove('e2'), true);
  assert.equal(devices.remove('d1'), true);
  assert.deepEqual(pushSubscriptions.list(), [{ endpoint: 'e3', keys, deviceId: 'd2' }]);
});

test('goals, their chats and their proofs are read back as they were written', (t) => {
  const store = freshStore(t);
  const heard: string[] = [];
  store.onChange((change) => heard.push(...change.goals));
  const goal = {
    id: 'g', projectId: 'p', leadChatId: 'c', title: 'Fast', wish: 'Under 17 ms', state: 'working', round: 1, question: null, capShare: 0.08, usedShare: null,
    land: { how: 'commit', into: null, after: null }, folder: '/w', branch: 'b', base: null, cutFrom: 'main', createdAt: 1, changedAt: 1, endedAt: null,
  } as const;
  store.goals.add(goal);
  assert.deepEqual(store.goals.get('g'), goal);
  store.goals.change('g', { state: 'needs-you', question: { id: 'q', text: 'More?', options: ['Yes'] } });
  assert.deepEqual(store.goals.list(), [{ ...goal, state: 'needs-you', question: { id: 'q', text: 'More?', options: ['Yes'] } }]);

  store.goalChats.add({ goalId: 'g', chatId: 'c', round: 1, role: 'maker' });
  assert.deepEqual([store.goalChats.ofGoal('g'), store.goalChats.ofChat('c')], [[{ goalId: 'g', chatId: 'c', round: 1, role: 'maker' }], [{ goalId: 'g', chatId: 'c', round: 1, role: 'maker' }]]);

  const proof = { id: 'x', round: 1, kind: 'measure', text: 'Frame', ok: true, old: false, value: '16.4', target: '< 17', chatId: null, at: 2 } as const;
  store.proofs.add({ ...proof, goalId: 'g' });
  store.proofs.makeOld('g');
  const [read] = store.proofs.ofGoal('g');
  assert.deepEqual(read, { ...proof, goalId: 'g', old: true });
  assert.deepEqual(ProofSchema.parse(read), { ...proof, old: true });
  assert.deepEqual(heard, ['g', 'g', 'g', 'g', 'g']);
});

test('what is asked after every change of a chat reads no more of them however many there are', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  t.after(() => store.close());
  for (const id of ['a', 'b', 'c', 'd']) addChat(store, id);
  store.chats.change('a', { sleepsUntil: 30 });
  store.chats.change('b', { goesOnAt: 20 });
  assert.deepEqual([store.chats.nextAlarm(), store.chats.due(20).map(({ id }) => id), store.chats.due(30).map(({ id }) => id).sort()], [20, ['b'], ['a', 'b']]);
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => db.close());
  const scans = (query: string, ...values: number[]) => db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...values).map(({ detail }) => String(detail)).filter((step) => /^SCAN chats(?! USING .*INDEX)/.test(step));
  assert.deepEqual([scans(nextAlarm), scans(dueBy, 1), scans(warmAndLarge, 1, 1)], [[], [], []]);
});

test('what one chat did to files is found without what the others did', (t) => {
  const store = freshStore(t);
  addChat(store, 'd');
  store.beginRun('d', 'run-2');
  for (const id of ['c', 'd']) store.foldEvents(id, store.chats.get(id)!.epoch, [{ seq: 1, at: 5, event: { type: 'act', itemId: id, act: { kind: 'change', files: [{ path: `${id}.txt`, how: 'edit' }] }, state: 'ok' } }]);
  assert.deepEqual(store.deedsSince(0).map(({ path }) => path).sort(), ['/w/c.txt', '/w/d.txt']);
  assert.deepEqual([store.deedsSince(0, 'd'), store.deedsSince(6, 'd')], [[{ chatId: 'd', path: '/w/d.txt' }], []]);
});

test('a project is known once by its path, and tells when it is missing', (t) => {
  const { projects } = freshStore(t);
  assert.throws(() => projects.add({ id: 'q', name: 'Q', path: '/w', missing: false }), /UNIQUE/);
  projects.change('p', { missing: true });
  assert.deepEqual(projects.list(), [{ id: 'p', name: 'P', path: '/w', missing: true }]);
});

test('a waiting message is as old as its words: half of one that was split is no newer, one rewritten or joined with a newer one is', (t) => {
  const { outbox } = freshStore(t);
  for (const [id, at] of [['a', 1], ['b', 2], ['c', 3]] as const) outbox.add('c', { ...message(id), from: 'person' }, at);
  outbox.split('c', 'a', ['one', 'two'], 'a2');
  outbox.change('c', 'b', 'B', 9);
  // Told again, because the line broke.
  outbox.change('c', 'b', 'B', 12);
  assert.deepEqual(['a', 'a2', 'b'].map((id) => outbox.writtenAt('c', id)), [1, 1, 9]);
  assert.equal(outbox.join('c', 'b', (first, second) => ({ ...first, text: `${first.text} ${second.text}` })), true);
  assert.deepEqual([outbox.writtenAt('c', 'a2'), outbox.writtenAt('c', 'nobody')], [9, null]);
  outbox.add('c', { ...message('d'), from: 'app' }, 4);
  outbox.split('c', 'd', ['of', 'ours'], 'd2');
  outbox.add('c', message('e'), 5);
  assert.deepEqual(['d', 'd2', 'e'].map((id) => outbox.writtenAt('c', id)), [null, null, null], 'words of the app or of a schedule are nobody\'s answer');
});
