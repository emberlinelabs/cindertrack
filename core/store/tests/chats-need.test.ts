import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent, Ask } from '../../../protocol/events.ts';
import { ChatLineSchema } from '../../../protocol/wire.ts';
import { addChat, began, freshStore, over, rows, says, tell } from './help.ts';

const message = (id: string, text = id) => ({ id, text, files: [] });
const person = (id: string): AgentEvent => ({ type: 'words', itemId: id, who: 'person', full: id });
const question: Ask = { kind: 'plan', text: 'So?' };
const used = (more = {}): AgentEvent => ({ type: 'used', input: 1, cacheRead: 5, cacheWritten: 0, output: 2, ...more });

test('what a chat began with stays with it and is not in its line', (t) => {
  const store = freshStore(t);
  const start = { skills: [{ id: 'lean', folder: '/s' }], helpers: false, toolNames: ['goal_open'], preface: 'Hi', moreFolders: ['/x'] };
  store.chats.change('c', { start, resumeFrom: { agentSession: 's', upTo: 'm1' }, goesOnAt: 5, goesOnTries: 1 });
  const chat = store.chats.get('c')!;
  assert.deepEqual([chat.start, chat.resumeFrom, chat.goesOnAt, chat.goesOnTries], [start, { agentSession: 's', upTo: 'm1' }, 5, 1]);
  const [line] = store.chats.lines();
  assert.deepEqual(ChatLineSchema.parse(line), line);
});

test('a waiting chat counts from its oldest question, a working one from its turn without those waits, a resting one from nothing', (t) => {
  const store = freshStore(t);
  const since = () => store.chats.get('c')!.since;
  tell(store, began());
  assert.equal(since(), 1000);
  tell(store, { type: 'ask', askId: 'q1', ask: question }, { type: 'ask', askId: 'q2', ask: question });
  assert.equal(since(), 2000);
  store.asks.answer('c', 'q1', { kind: 'plan', agreed: true }, 'phone', 2500);
  assert.equal(since(), 3000);
  tell(store, { type: 'ask-over', askId: 'q2', answer: null });
  assert.equal(since(), 2500);
  tell(store, over());
  assert.equal(since(), null);
});

test('warm for as long as the provider keeps its cache, from the last answer on; unknown is not warm', (t) => {
  const store = freshStore(t);
  const warm = () => store.chats.get('c')!.warmUntil;
  tell(store, began(), used());
  assert.equal(warm(), null);
  tell(store, used({ cacheMs: 300_000 }));
  assert.equal(warm(), 3000 + 300_000);
  tell(store, used({ cacheMs: 3_600_000, cacheRead: 0, cacheWritten: 9 }));
  assert.equal(warm(), 4000 + 3_600_000);
  tell(store, used({ cacheMs: 3_600_000, cacheRead: 0 }));
  assert.equal(warm(), 4000 + 3_600_000, 'a reply that used no cache keeps nothing warm');
});

test('the agent begins a session of its own: the place it was to be taken up from is done with', (t) => {
  const store = freshStore(t);
  store.chats.change('c', { agentSession: 'old', resumeFrom: { agentSession: 'old', upTo: 'm1' } });
  tell(store, { type: 'identity', agentSession: 'new' });
  assert.deepEqual([store.chats.get('c')!.agentSession, store.chats.get('c')!.resumeFrom], ['new', null]);
});

test('a message is on its way under one id, and under a new one after it came back', (t) => {
  const { outbox } = freshStore(t);
  outbox.add('c', message('a'), 1);
  outbox.give('c', 'a');
  const [first] = outbox.toTell('c');
  assert.deepEqual(first!.command, { type: 'send', message: message('a') });
  assert.deepEqual(outbox.toTell('c'), [first], 'asked again it is the same one');
  outbox.giveBack('c', ['a']);
  assert.deepEqual([outbox.toTell('c'), outbox.next('c')], [[], message('a')]);
  outbox.give('c', 'a');
  assert.notEqual(outbox.toTell('c')[0]!.key, first!.key);
  assert.equal(outbox.ofKey('c', first!.key), null, 'an answer to the first is about nothing any more');
  assert.equal(outbox.ofKey('c', outbox.toTell('c')[0]!.key)!.id, 'a');
});

test('what comes back goes to the front, in its old order, as messages of their own', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  for (const id of ['a', 'b', 'c']) outbox.add('c', message(id), 1);
  outbox.give('c', 'a');
  outbox.add('c', message('s'), 2);
  outbox.give('c', 's', 'steer');
  outbox.move('c', 'c', 0);
  assert.deepEqual(outbox.toTell('c').map(({ command }) => command.type), ['send', 'steer']);
  outbox.giveBack('c', ['a', 's']);
  assert.deepEqual(store.chats.lines()[0]!.queue.map(({ id }) => id), ['a', 's', 'c', 'b']);
  outbox.give('c', 's');
  assert.equal(outbox.toTell('c')[0]!.command.type, 'send');
});

test('other commands go beside the messages: they are in no queue, and are gone once carried out', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  outbox.add('c', message('a'), 1);
  outbox.command('c', { type: 'change', options: { effort: 'high' } }, 2);
  outbox.command('c', { type: 'stop' }, 3);
  const told = outbox.toTell('c');
  assert.deepEqual(told.map(({ command }) => command), [{ type: 'change', options: { effort: 'high' } }, { type: 'stop' }]);
  assert.deepEqual([store.chats.lines()[0]!.queue.length, outbox.next('c')!.id], [1, 'a']);
  for (const { id } of told) outbox.remove('c', id);
  assert.deepEqual(outbox.toTell('c'), []);
});

test('words of a person in the rows say that their message was read, wherever it stood', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  for (const id of ['a', 'b', 'c']) outbox.add('c', message(id), 1);
  outbox.give('c', 'a');
  outbox.mark('c', 'b', 'given');
  tell(store, person('a'), person('b'), person('c'));
  outbox.giveBack('c');
  assert.deepEqual([outbox.toTell('c'), outbox.next('c')], [[], null]);
  assert.equal(outbox.add('c', message('a'), 9), false);
});

test('a message stands in the queue until its row is there; what is on its way comes first and does not count for moving', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  const queue = () => store.chats.lines()[0]!.queue.map(({ id }) => id);
  tell(store, began());
  for (const id of ['a', 'b', 'c', 'd']) outbox.add('c', message(id), 1);
  outbox.give('c', 'd', 'steer');
  assert.deepEqual(queue(), ['d', 'a', 'b', 'c']);
  outbox.mark('c', 'd', 'given');
  outbox.move('c', 'c', 1);
  assert.deepEqual(queue(), ['d', 'c', 'a', 'b'], 'the page counts from the top of what it shows');
  tell(store, person('d'));
  assert.deepEqual(queue(), ['c', 'a', 'b']);
});

test('words the app wrote for the person say so in their row', (t) => {
  const store = freshStore(t);
  store.outbox.add('c', { ...message('m1'), from: 'app' }, 1);
  store.outbox.add('c', message('m2'), 1);
  tell(store, person('m1'), person('m2'));
  assert.deepEqual(rows(store).map(({ body }) => body), [
    { who: 'person', text: 'm1', files: [], messageId: 'm1', from: 'app' }, { who: 'person', text: 'm2', files: [], messageId: 'm2' },
  ]);
});

test('what the agent has and did not read comes back when a turn is cut off, not when one ends well', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  const give = (id: string, how: 'send' | 'steer' = 'send') => {
    outbox.add('c', message(id), 1);
    outbox.give('c', id, how);
    outbox.mark('c', id, 'given');
  };
  const back = () => {
    outbox.sortOut('c');
    return store.chats.lines()[0]!.queue.map(({ id }) => id).filter((id) => !outbox.isAway('c', id));
  };
  give('a');
  tell(store, began('t1'), person('a'));
  give('s', 'steer');
  tell(store, over('t1'));
  assert.deepEqual(back(), [], 's may still get a turn');
  tell(store, { type: 'turn-began', turnId: 't2', woken: true }, over('t2'));
  assert.deepEqual(back(), []);
  tell(store, began('t3'), { type: 'turn-over', turnId: 't3', how: 'stopped' });
  assert.deepEqual(back(), ['s']);
  give('b');
  assert.deepEqual(back(), ['s'], 'an earlier stop is not about it');
});

test('a message has its turn once one began after it was given', (t) => {
  const store = freshStore(t);
  const { outbox } = store;
  tell(store, began('t1'), over('t1'));
  outbox.add('c', message('a'), 1);
  outbox.give('c', 'a');
  assert.equal(outbox.awaitsTurn('c'), true);
  outbox.mark('c', 'a', 'given');
  assert.equal(outbox.awaitsTurn('c'), true);
  tell(store, began('t2'));
  assert.equal(outbox.awaitsTurn('c'), false);
});

test('the core can say something itself, and the next event of the runner still counts', (t) => {
  const store = freshStore(t);
  tell(store, began());
  store.say('c', { itemId: 'n1', level: 'warning', text: 'Look' }, 5);
  tell(store, over());
  assert.deepEqual(rows(store).map(({ kind }) => kind), ['turn', 'said']);
  assert.equal(store.chats.get('c')!.state, 'resting');
});

test('a branch has the rows before the place it begins from, or all, and its chat goes on from there', (t) => {
  const store = freshStore(t);
  tell(store, began('t1'), person('m1'), says('w1', 'x'), over('t1'), began('t2'), person('m2'), says('w2', 'y'), over('t2'));
  addChat(store, 'd');
  addChat(store, 'e');
  store.copyRows('c', 'd', 'm2');
  store.copyRows('c', 'e', null);
  const ids = (chatId: string) => rows(store, chatId).map(({ itemId }) => itemId);
  assert.deepEqual([ids('d'), ids('e')], [['t1', 'm1', 'w1'], ['t1', 'm1', 'w1', 't2', 'm2', 'w2']]);
  assert.throws(() => store.copyRows('c', 'd', 'nothing'));
  store.beginRun('d', 'r');
  store.foldEvents('d', 0, [{ seq: 1, at: 9e6, event: says('w3', 'z') }]);
  assert.deepEqual(ids('d'), ['t1', 'm1', 'w1', 'w3']);
  assert.deepEqual(store.findWords('y', 9).map(({ chatId }) => chatId).sort(), ['c', 'e'], 'the search finds both');
});

test('a turn that was taken back is known to be there no more', (t) => {
  const store = freshStore(t);
  tell(store, began('t1'), person('m1'), over('t1'));
  assert.deepEqual([store.wasTakenBack('c', 'm1'), store.wasTakenBack('c', 'x')], [false, false]);
  store.rewind('c', 'm1');
  assert.equal(store.wasTakenBack('c', 'm1'), true);
});

test('the turns since a moment: of all chats and epochs, each once, copies not at all', (t) => {
  const store = freshStore(t);
  store.chats.change('c', { model: 'big' });
  tell(store, began('t1'), used(), over('t1'), began('t2'), used(), used(), over('t2'), began('t3'), used());
  const from = (since: number) => store.turns(since).map(({ from: at }) => at);
  assert.deepEqual(from(0), [1000, 4000, 8000]);
  assert.deepEqual(from(3000), [4000, 8000], 'ended at 3000');
  assert.deepEqual(store.turns(5000)[0], {
    chatId: 'c', adapter: 'scripted', model: 'big', from: 4000, to: 7000, used: { input: 2, cacheRead: 10, cacheWritten: 0, output: 4 },
  });
  assert.equal(store.turns(5000)[1]!.to, null);
  tell(store, over('t3'));
  store.rewind('c', 't2');
  assert.deepEqual(from(0), [1000, 4000, 8000], 'what was taken back was still paid for');
  addChat(store, 'd', { createdAt: 20_000 });
  store.copyRows('c', 'd', null);
  assert.equal(store.turns(0).length, 3);
});

test('the chats with something to do after a start', (t) => {
  const store = freshStore(t);
  store.endRun('c');
  for (const id of ['going', 'waiting', 'held', 'run', 'idle']) addChat(store, id);
  store.outbox.command('going', { type: 'fold' }, 1);
  for (const id of ['waiting', 'held']) store.outbox.add(id, message('m'), 1);
  store.outbox.hold('held', true);
  store.beginRun('run', 'r1');
  assert.deepEqual(store.chats.busy().sort(), ['going', 'run', 'waiting']);
});
