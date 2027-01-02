import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import type { AgentEvent, Ask, FileChange } from '../../../protocol/events.ts';
import { ItemSchema, type ItemKind, type ItemOf } from '../../../protocol/items.ts';
import { ChatLineSchema } from '../../../protocol/wire.ts';
import { openStore, type Change, type Store } from '../open.ts';
import { addChat, began, freshFile, freshStore, numbered, over, rows, says, tell } from './help.ts';

function row<K extends ItemKind>(store: Store, itemId: string, kind: K): ItemOf<K> {
  const [item] = store.rowsOf('c', [itemId]);
  assert.equal(item?.kind, kind);
  return item as ItemOf<K>;
}

const act = (itemId: string, state: 'running' | 'ok' | 'failed', more: Partial<Extract<AgentEvent, { type: 'act' }>> = {}): AgentEvent => ({
  type: 'act',
  itemId,
  act: { kind: 'run', command: 'ls' },
  state,
  ...more,
});
const question: Ask = { kind: 'plan', text: 'So?' };
const nothing = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };

test('what the agent says of its options stands in the chat, and the rest stays', (t) => {
  const store = freshStore(t);
  const before = store.chats.get('c')!.options;
  tell(store, { type: 'options', permission: 'plan' });
  assert.deepEqual(store.chats.get('c')!.options, { ...before, permission: 'plan' });
});

test('of what is only being written nothing is kept and nobody is told; it is not read twice', (t) => {
  const store = freshStore(t);
  const { seq, runnerSeq } = store.chats.get('c')!;
  const told: unknown[] = [];
  store.onChange((change) => void told.push(change));
  tell(store, { type: 'writing', itemId: 'x', tool: 'surface_put', at: 0, add: '{' });
  assert.deepEqual([store.chats.get('c')!.seq, store.chats.get('c')!.runnerSeq, told], [seq, runnerSeq + 1, []]);
  assert.deepEqual(store.olderRows('c', Number.MAX_SAFE_INTEGER, 10).items, []);
});

test('words with the same itemId become one row; first_seq stays, last_seq moves', (t) => {
  const store = freshStore(t);
  tell(store, says('w1', 'Hello '));
  const before = row(store, 'w1', 'words');
  tell(store, says('w2', 'x'), says('w1', 'there'));
  const after = row(store, 'w1', 'words');
  assert.equal(after.body.text, 'Hello there');
  assert.equal(after.firstSeq, before.firstSeq);
  assert.ok(after.lastSeq > row(store, 'w2', 'words').lastSeq);
  assert.deepEqual(rows(store).map((item) => item.itemId), ['w1', 'w2']);
});

test('full takes the place of the text; what only grew is told as growth', (t) => {
  const store = freshStore(t);
  tell(store, says('w1', 'ab'), { type: 'thought', itemId: 'h1', add: 'Hm' });
  assert.deepEqual(tell(store, says('w1', 'c'), says('w1', 'd')).grown, [{ itemId: 'w1', at: 2, add: 'cd' }]);

  const same = tell(store, { type: 'words', itemId: 'w1', who: 'agent', full: 'abcd' });
  assert.deepEqual([same.items, same.grown], [[], []], 'the whole text after its parts is nothing new');

  assert.deepEqual(tell(store, { type: 'thought', itemId: 'h1', full: 'Hm, so' }).grown, [{ itemId: 'h1', at: 2, add: ', so' }]);
  const other = tell(store, { type: 'words', itemId: 'w1', who: 'agent', full: 'Other' });
  assert.deepEqual([other.grown, other.items.map((item) => item.itemId)], [[], ['w1']]);
  assert.equal(row(store, 'w1', 'words').body.text, 'Other');
});

test('words of a person carry the id of their message and their files', (t) => {
  const store = freshStore(t);
  const files = [{ name: 'a.png', mime: 'image/png', path: '/a.png', bytes: 3 }];
  tell(store, { type: 'words', itemId: 'm1', who: 'person', full: 'hi', files });
  assert.deepEqual(row(store, 'm1', 'words').body, { who: 'person', text: 'hi', files, messageId: 'm1' });
});

test('a message that was read is told as a change of its chat, once', (t) => {
  const store = freshStore(t);
  store.outbox.add('c', { id: 'm1', text: 'hi', files: [] }, 1);
  store.outbox.give('c', 'm1');
  const told: string[][] = [];
  store.onChange((change) => void told.push(change.chats));
  tell(store, { type: 'words', itemId: 'm1', who: 'person', full: 'hi' });
  tell(store, { type: 'words', itemId: 'm1', who: 'person', full: 'hi' });
  assert.deepEqual(told, [['c']]);
});

test('an act that ends keeps its place among the rows', (t) => {
  const store = freshStore(t);
  tell(store, began(), act('a1', 'running'), says('w1', 'x'));
  tell(store, act('a1', 'ok', { output: { exitCode: 0 } }));
  assert.deepEqual(rows(store).map((item) => item.itemId), ['t1', 'a1', 'w1']);
  const { body } = row(store, 'a1', 'act');
  assert.deepEqual([body.state, body.output, body.endedAt], ['ok', { exitCode: 0 }, 4000]);
});

test('a command that ended with another code than 0 has failed, though its agent calls the call completed', (t) => {
  const store = freshStore(t);
  const ended = (itemId: string, exitCode: number | null, more = {}) => {
    tell(store, act(itemId, 'running', more), act(itemId, 'ok', { output: { text: 'x', exitCode }, ...more }));
    return row(store, itemId, 'act').body.state;
  };
  assert.deepEqual([ended('a1', 1), ended('a2', 0), ended('a3', null)], ['failed', 'ok', 'ok']);
  assert.equal(ended('a4', 1, { act: { kind: 'search', query: 'x' } }), 'ok', 'finding nothing is an answer');
});

test('an act that a Stop ended was cut off and did not fail, also when its command gives a code; one that was done is done', (t) => {
  const store = freshStore(t);
  tell(store, began(), act('a1', 'failed', { stopped: true }), act('a2', 'ok', { stopped: true, output: { exitCode: 143 } }), act('a3', 'ok', { stopped: true }), act('a4', 'failed'));
  assert.deepEqual(['a1', 'a2', 'a3', 'a4'].map((id) => row(store, id, 'act').body.state), ['lost', 'lost', 'ok', 'failed']);
});

test('one file is one file, named from the folder, whole or through a link, in acts and in questions', (t) => {
  const store = openStore(freshFile(t));
  t.after(() => store.close());
  const top = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-names-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  mkdirSync(path.join(top, 'real'));
  writeFileSync(path.join(top, 'real', 'fruit.txt'), 'x');
  writeFileSync(path.join(top, 'beside.txt'), 'x');
  symlinkSync(path.join(top, 'real'), path.join(top, 'project'));
  symlinkSync('fruit.txt', path.join(top, 'real', 'link.txt'));
  const folder = path.join(top, 'project');
  addChat(store, 'c', { folder });
  store.beginRun('c', 'run-1');
  const change = (said: string, how: FileChange['how'] = 'edit') => ({ act: { kind: 'change' as const, files: [{ path: said, how }] } });
  const names = (itemId: string) => (row(store, itemId, 'act').body.act as { files: FileChange[] }).files.map((file) => path.relative(top, file.path));

  tell(store, act('a1', 'running', change('fruit.txt')), act('a1', 'running', change('./link.txt')), act('a1', 'ok', change(path.join(top, 'real', 'fruit.txt'))));
  assert.deepEqual(names('a1'), ['project/fruit.txt']);
  tell(store, act('a2', 'ok', change('new/deep.txt', 'new')), act('a3', 'ok', change('../beside.txt')), act('a4', 'ok', change('link.txt', 'delete')));
  assert.deepEqual([names('a2'), names('a3'), names('a4')], [['project/new/deep.txt'], ['beside.txt'], ['project/link.txt']]);
  tell(store, act('a5', 'ok', { act: { kind: 'read', path: 'link.txt' } }), act('a6', 'ok', { act: { kind: 'read', path: '~/x' } }));
  const read = (itemId: string) => (row(store, itemId, 'act').body.act as { path: string }).path;
  assert.deepEqual([read('a5'), read('a6')], [path.join(folder, 'fruit.txt'), '~/x']);

  tell(store, { type: 'ask', askId: 'q1', ask: { kind: 'permission', ...change('link.txt'), fields: [{ name: 'path', value: 'link.txt' }], choices: [] } });
  const { ask } = row(store, 'ask:q1', 'ask').body;
  assert.deepEqual(ask, { kind: 'permission', ...change(path.join(folder, 'fruit.txt')), fields: [{ name: 'path', value: 'link.txt' }], choices: [] });
});

test('an end that says less does not wipe what the act said first', (t) => {
  const store = freshStore(t);
  const file: FileChange = { path: '/w/a.ts', how: 'edit', diff: '@@ -1 +1 @@', added: 1 };
  const change = (...files: FileChange[]) => ({ act: { kind: 'change' as const, files } });
  tell(store, act('a1', 'running', change(file, { path: '/w/b.ts', how: 'new' })), act('a1', 'ok', change({ path: '/w/a.ts', how: 'edit', added: 2 })));
  assert.deepEqual(row(store, 'a1', 'act').body.act, { kind: 'change', files: [{ ...file, added: 2 }, { path: '/w/b.ts', how: 'new' }] });

  tell(store, act('a2', 'running', { act: { kind: 'run', command: 'ls', note: 'List' } }), act('a2', 'ok', { act: { kind: 'other', name: 'Bash', input: {} } }));
  assert.deepEqual(row(store, 'a2', 'act').body.act, { kind: 'run', command: 'ls', note: 'List' });

  const plan = (state: 'doing' | 'done') => ({ act: { kind: 'plan' as const, steps: [{ text: 'x', state }] } });
  tell(store, act('a3', 'running', plan('doing')), act('a3', 'ok', plan('done')));
  assert.deepEqual(row(store, 'a3', 'act').body.act, plan('done').act, 'a newer plan counts, though it is shorter');
});

test('rows belong to the turn that runs; what the agent used is added to it', (t) => {
  const store = freshStore(t);
  const used: AgentEvent = { type: 'used', model: 'm1', input: 1, cacheRead: 2, cacheWritten: 3, output: 4, context: { used: 10, size: 100 } };
  tell(store, says('w0', 'x'), { type: 'turn-began', turnId: 't1', woken: true }, says('w1', 'x'), used, used);
  assert.equal(store.chats.get('c')!.state, 'working');
  const { chat } = tell(store, { type: 'turn-over', turnId: 't1', how: 'failed', error: { code: 'x', text: 'X' } }, says('w2', 'x'));
  assert.deepEqual(rows(store).map((item) => item.turnId), [null, 't1', 't1', null]);
  assert.deepEqual(row(store, 't1', 'turn').body, {
    woken: true, endedAt: 6000, how: 'failed', error: { code: 'x', text: 'X' }, model: 'm1', used: { input: 2, cacheRead: 4, cacheWritten: 6, output: 8 }, context: 10,
  });
  assert.deepEqual([chat.state, chat.since, chat.unread], ['resting', null, true]);
  assert.deepEqual(store.chats.get('c')!.context, { used: 10, size: 100 });
});

test('what another model did beside a turn counts for the turn, which keeps the model that answered', (t) => {
  const store = freshStore(t);
  const used = { type: 'used' as const, input: 1, cacheRead: 0, cacheWritten: 0, output: 1 };
  tell(store, began(), { ...used, model: 'opus' }, { ...used, model: 'haiku', aside: true });
  const turn = store.olderRows('c', Number.MAX_SAFE_INTEGER, 9).items.find(({ kind }) => kind === 'turn')! as ItemOf<'turn'>;
  assert.deepEqual([turn.body.model, turn.body.used.input], ['opus', 2]);
});

test('what a helper of the agent\'s own is at stands with it, for who sees no more than the line of the chat', (t) => {
  const store = freshStore(t);
  const item = { id: 'b', kind: 'helper' as const, title: 'Look', since: 1, canStop: true, itemId: 'a1' };
  const doing = () => store.chats.get('c')!.background.map((one) => one.doing?.text);
  tell(store, began(), act('a1', 'running'), { type: 'background', items: [item] }, act('a2', 'running', { parent: 'a1' }));
  const [at] = doing();
  assert.ok(at);
  tell(store, { type: 'background', items: [item, { ...item, id: 'c', itemId: 'a9' }] }, act('a3', 'ok', { parent: 'a9' }));
  assert.deepEqual(doing(), [at, undefined], 'also when another one begins');
  tell(store, act('a2', 'ok', { parent: 'a1' }));
  assert.deepEqual(doing(), [undefined, undefined]);
});

test('a helper of the agent\'s own says what it runs on, also when its model is told late', (t) => {
  const store = freshStore(t);
  const helper = (model?: string): AgentEvent => ({ type: 'act', itemId: 'a1', act: { kind: 'helper', title: 'Look', effort: 'low', ...(model && { model }) }, state: 'running' });
  const shown = () => store.chats.get('c')!.background.map(({ model, effort }) => [model, effort]);
  tell(store, began(), helper(), { type: 'background', items: [{ id: 'b', kind: 'helper', title: 'Look', since: 1, canStop: true, itemId: 'a1' }] });
  assert.deepEqual(shown(), [[undefined, 'low']]);
  tell(store, helper('opus-5'));
  assert.deepEqual(shown(), [['opus-5', 'low']]);
});

test('helpers that a helper waits for stand within it as long as they work, whatever the agent lists', (t) => {
  const store = freshStore(t);
  const helper = (itemId: string, state: 'running' | 'ok', parent?: string): AgentEvent => ({ type: 'act', itemId, act: { kind: 'helper', title: itemId }, state, ...(parent && { parent }) });
  const item = { id: 'b', kind: 'helper' as const, title: 'one', since: 1, canStop: true, itemId: 'one' };
  const shown = () => store.chats.get('c')!.background.map(({ itemId, within, doing, canStop }) => [itemId, within, doing?.text, canStop]);
  tell(store, began(), helper('one', 'running'), helper('two', 'running', 'one'));
  assert.deepEqual(shown(), [], 'the turn waits for the first, so both are part of it');
  tell(store, { type: 'background', items: [item] }, helper('three', 'running', 'two'), act('a', 'running', { parent: 'three' }));
  const doing = shown()[2]![2];
  assert.ok(doing);
  assert.deepEqual(shown().map(([id, within, , canStop]) => [id, within, canStop]), [['one', undefined, true], ['two', 'one', false], ['three', 'two', false]]);
  tell(store, { type: 'background', items: [item, { ...item, id: 'b2', itemId: 'two', within: 'one' }] });
  assert.deepEqual(shown().map(([id, within, , canStop]) => [id, within, canStop]), [['one', undefined, true], ['two', 'one', true], ['three', 'two', false]], 'each once');
  assert.equal(shown()[2]![2], doing);
  tell(store, helper('three', 'ok', 'two'));
  assert.deepEqual(shown().map(([id]) => id), ['one', 'two']);
  tell(store, helper('four', 'running', 'two'), { type: 'background', items: [] });
  assert.deepEqual(shown(), [], 'nothing stays behind the first');
  tell(store, { type: 'background', items: [item] });
  assert.deepEqual(shown().map(([id]) => id), ['one'], 'called again it does not bring back what went with it');
  tell(store, helper('z', 'running', 'one'));
  tell(store, helper('b', 'running', 'one'));
  tell(store, act('x', 'running', { parent: 'b' }));
  tell(store, helper('c', 'running', 'b'));
  assert.deepEqual(shown().map(([id]) => id), ['one', 'z', 'b', 'c'], 'in the order they began, also read anew');
});

test('at the end of a turn acts that still run are lost, but not those in the background', (t) => {
  const store = freshStore(t);
  const background: AgentEvent = { type: 'background', items: [{ id: 'b', kind: 'command', title: 'ls', since: 1, canStop: true, itemId: 'a2' }] };
  tell(store, began(), act('a1', 'running'), act('a2', 'running'), act('a3', 'ok'), act('a4', 'running', { parent: 'a2' }), background, over());
  const states = () => ['a1', 'a2', 'a3', 'a4'].map((id) => row(store, id, 'act').body.state);
  assert.deepEqual(states(), ['lost', 'running', 'ok', 'running'], 'a4 is the work of a helper in the background');
  tell(store, act('a4', 'ok'), act('a2', 'ok'), { type: 'background', items: [] });
  assert.deepEqual(states(), ['lost', 'ok', 'ok', 'ok']);
});

test('a turn that begins while another is open ends that one as lost', (t) => {
  const store = freshStore(t);
  tell(store, began('t1'), began('t2'), over('t1'));
  assert.deepEqual(['t1', 't2'].map((id) => row(store, id, 'turn').body.how), ['lost', 'running']);
});

test('a question makes a row and closes it, with the answer or without', (t) => {
  const store = freshStore(t);
  tell(store, began(), act('a1', 'running', { parent: 'h1' }), { type: 'ask', askId: 'q1', itemId: 'a1', ask: question }, { type: 'ask', askId: 'q2', ask: question });
  assert.equal(store.chats.get('c')!.state, 'asking');
  assert.equal(row(store, 'ask:q1', 'ask').parent, 'h1');
  const answer = { kind: 'plan', agreed: true } as const;
  tell(store, { type: 'ask-over', askId: 'q1', answer });
  assert.equal(store.chats.get('c')!.state, 'asking', 'one is still open');
  tell(store, { type: 'ask-over', askId: 'q2', answer: null });
  assert.equal(store.chats.get('c')!.state, 'working');
  assert.deepEqual(row(store, 'ask:q1', 'ask').body, { askId: 'q1', actId: 'a1', ask: question, answer, state: 'answered', by: null, answeredAt: 5000 });
  assert.deepEqual(row(store, 'ask:q2', 'ask').body, { askId: 'q2', ask: question, answer: null, state: 'gone', by: null, answeredAt: 6000 });
});

test('a turn has worked since it began, moved on by what a person was waited for and the computer slept', (t) => {
  const store = freshStore(t);
  tell(store, began(), act('a1', 'running'), { type: 'ask', askId: 'q1', ask: question });
  assert.equal(store.chats.get('c')!.since, 3000, 'since it asks');
  store.asks.answer('c', 'q1', { kind: 'plan', agreed: true }, 'd', 23_000);
  assert.deepEqual([store.chats.get('c')!.state, store.chats.get('c')!.since], ['working', 21_000]);
  store.slept(10_000, 30_000);
  assert.equal(store.chats.get('c')!.since, 28_000, 'what overlaps counts once');
  store.slept(100_000, 200_000);
  tell(store, over());
  // Known only when the turn is over: the first look came after its end.
  assert.deepEqual(row(store, 't1', 'turn').body.slept, [{ from: 10_000, to: 30_000 }, { from: 100_000, to: 200_000 }]);
  assert.deepEqual(store.pauses('c'), [{ from: 3000, to: 23_000 }, { from: 10_000, to: 30_000 }, { from: 100_000, to: 200_000 }]);
  store.slept(1_000_000, 2_000_000);
  assert.equal(row(store, 't1', 'turn').body.slept!.length, 2, 'a turn that was over does not know of it');

  store.asks.put('c', 'app:q', question, 5);
  store.asks.answer('c', 'app:q', { kind: 'plan', agreed: true }, 'd', 9);
  store.asks.reopen('c', 'app:q');
  assert.equal(row(store, 'ask:app:q', 'ask').body.answeredAt, undefined);
});

test('limits, identity, background and a native goal change only the chat and are given back', (t) => {
  const store = freshStore(t);
  const limits = [{ id: 'week', share: 0.4, resetsAt: null, blocked: false }];
  const events: AgentEvent[] = [
    { type: 'limits', limits },
    { type: 'identity', agentSession: 's1', model: 'm' },
    { type: 'background', items: [] },
    { type: 'native-goal', text: 'Win', used: 2 },
  ];
  const folded = tell(store, ...events);
  assert.deepEqual(folded, { items: [], grown: [], chat: { limits, agentSession: 's1', model: 'm', background: [], nativeGoal: { text: 'Win', used: 2 } }, native: events });
  const chat = store.chats.get('c')!;
  assert.deepEqual([chat.limits, chat.agentSession, chat.nativeGoal, chat.seq], [limits, 's1', { text: 'Win', used: 2 }, 0]);
});

test('while its context is folded a chat says so, and no longer once it is, was given up, or its turn or its runner is gone', (t) => {
  const store = freshStore(t);
  const doing = () => store.chats.get('c')!.doing;
  const folding: AgentEvent = { type: 'folding', on: true };
  const ends: [string, () => void][] = [
    ['it is folded', () => tell(store, { type: 'folded', itemId: 'f1', reason: 'full' })],
    ['given up', () => tell(store, { type: 'folding', on: false })],
    ['its turn is over', () => tell(store, over())],
    // Pi folds between two turns.
    ['gone, without a turn', () => void store.runGone('c', 9000)],
  ];
  tell(store, began());
  for (const [how, end] of ends) {
    tell(store, folding);
    assert.equal(doing()?.kind, 'fold');
    assert.equal(typeof doing()!.since, 'number');
    end();
    assert.equal(doing(), null, how);
  }
  assert.deepEqual(rows(store).map(({ kind }) => kind), ['turn', 'folded'], 'it is no row of its own');

  tell(store, began('t2'), act('a1', 'running'), { type: 'folding', on: false });
  assert.equal(doing()?.kind, 'run', 'what else it does stays');
});

const course: AgentEvent[] = [
  { type: 'words', itemId: 'm1', who: 'person', full: 'hello' },
  began(), says('w1', 'a'), says('w1', 'b'), act('a1', 'running'),
  { type: 'ask', askId: 'q1', ask: question }, { type: 'ask-over', askId: 'q1', answer: null },
  act('a1', 'ok'), { type: 'thought', itemId: 'h1', add: 'x' }, { type: 'used', input: 1, cacheRead: 0, cacheWritten: 0, output: 1 },
  { type: 'folding', on: true }, { type: 'folded', itemId: 'f1', reason: 'full' }, { type: 'said', itemId: 's1', level: 'info', text: 'x' }, over(),
];

test('the summary comes into the line of the fold that stands there already, and stays', (t) => {
  const store = freshStore(t);
  const folded = (more = {}): AgentEvent => ({ type: 'folded', itemId: 'f', reason: 'full', ...more });
  tell(store, began(), folded());
  assert.deepEqual(row(store, 'f', 'folded').body, { reason: 'full' });
  tell(store, folded({ summary: '1. The ring' }), folded(), over());
  assert.deepEqual(row(store, 'f', 'folded').body, { reason: 'full', summary: '1. The ring' });
  assert.equal(rows(store).filter(({ kind }) => kind === 'folded').length, 1);
});

test('how full the context is nobody knows after a fold that does not say it, until the next answer', (t) => {
  const store = freshStore(t);
  const used = (now: number): AgentEvent => ({ type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, context: { used: now, size: 1000 } });
  const known = () => store.chats.get('c')!.context;
  tell(store, began(), used(900), { type: 'folded', itemId: 'f', reason: 'person', blurs: true }, over());
  assert.equal(known(), null);
  tell(store, began('t2'), used(40), { type: 'folded', itemId: 'g', reason: 'full' });
  assert.deepEqual(known(), { used: 40, size: 1000 });
});

test('what fills the context stays known while it grows, and goes with a fold; the list is not told of it', (t) => {
  const store = freshStore(t);
  const parts = [{ kind: 'system' as const, tokens: 30 }, { kind: 'mcp' as const, tokens: 12, of: [{ name: 'figma', tokens: 12 }] }];
  const used = (now: number, more = {}): AgentEvent => ({ type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, context: { used: now, size: 1000, ...more } });
  const known = () => store.chats.get('c')!.context;
  tell(store, began(), used(100, { parts, foldsAt: 900 }), used(400), over());
  assert.deepEqual(known(), { used: 400, size: 1000, parts, foldsAt: 900 });
  assert.deepEqual(store.chats.lines(['c'])[0]!.context, { used: 400, size: 1000 });
  tell(store, used(410, { parts }));
  assert.deepEqual(known(), { used: 410, size: 1000, parts }, 'it compacts by itself no more');
  tell(store, used(400));
  tell(store, began('t2'), { type: 'folded', itemId: 'f', reason: 'full' }, over('t2'));
  assert.deepEqual(known(), { used: 400, size: 1000 }, 'what it was made of then is not what it is made of now');
});

test('folding the same events twice changes nothing', (t) => {
  const store = freshStore(t);
  const events = numbered(course);
  store.foldEvents('c', 0, events);
  const before = { rows: rows(store), chat: store.chats.get('c') };
  let heard = 0;
  store.onChange(() => heard++);
  assert.deepEqual(store.foldEvents('c', 0, events), { items: [], grown: [], chat: {}, native: [] });
  assert.deepEqual({ rows: rows(store), chat: store.chats.get('c') }, before);
  assert.equal(heard, 0);
});

test('however the events are cut into parts, the rows are the same, and fit their schemas', (t) => {
  const whole = freshStore(t);
  whole.foldEvents('c', 0, numbered(course));
  const single = freshStore(t);
  for (const event of numbered(course)) single.foldEvents('c', 0, [event]);
  assert.deepEqual(rows(single), rows(whole));
  assert.deepEqual(single.chats.get('c'), whole.chats.get('c'));
  for (const item of rows(whole)) assert.deepEqual(ItemSchema.parse(item), item);
  const [line] = whole.chats.lines();
  assert.deepEqual(ChatLineSchema.parse(line), line);
});

test('a later run counts its file from 1 again; the seqs of the rows go on', (t) => {
  const store = freshStore(t);
  tell(store, says('w1', 'a'), says('w2', 'b'));
  store.beginRun('c', 'run-1');
  assert.equal(store.chats.get('c')!.runnerSeq, 2, 'the same run goes on');
  store.beginRun('c', 'run-2');
  store.foldEvents('c', 0, numbered([says('w3', 'c')]));
  assert.deepEqual(rows(store).map((item) => item.firstSeq), [1, 2, 3]);
});

test('a page hears whether the process of the agent is there: once it has said something, until it ends or has to begin anew', (t) => {
  const store = freshStore(t);
  const isUp = () => store.chats.lines(['c'])[0]!.isUp;
  assert.equal(isUp(), undefined, 'it is only starting');
  tell(store, began(), over());
  assert.equal(isUp(), true);
  store.chats.change('c', { runStale: true });
  assert.equal(isUp(), undefined);
  store.chats.change('c', { background: [{ id: 'b', kind: 'command', title: 'ls', since: 1, canStop: true }] });
  assert.equal(isUp(), true, 'something still hangs on it, so it stays for the next message');
  store.chats.change('c', { runStale: false, background: [] });
  let isTold = false;
  store.onChange(({ chats }) => { isTold ||= chats?.includes('c') ?? false; });
  store.endRun('c');
  assert.deepEqual([isUp(), isTold], [undefined, true]);
  store.beginRun('c', 'run-2');
  assert.equal(isUp(), undefined);
});

test('a runner that is gone leaves nothing open', (t) => {
  const store = freshStore(t);
  const background: AgentEvent = { type: 'background', items: [{ id: 'b', kind: 'command', title: 'ls', since: 1, canStop: true, itemId: 'a1' }] };
  tell(store, began(), act('a1', 'running'), background, { type: 'ask', askId: 'q1', ask: question });
  const { chat } = store.runGone('c', 9000);
  assert.deepEqual([chat.state, chat.background], ['lost', []]);
  assert.deepEqual([row(store, 't1', 'turn').body.how, row(store, 'a1', 'act').body.state, row(store, 'ask:q1', 'ask').body.state], ['lost', 'lost', 'gone']);
  assert.deepEqual([store.asks.listOpen(), store.asks.toDeliver('c')], [[], []]);
  assert.deepEqual(store.runGone('c', 9999), { items: [], grown: [], chat: {}, native: [] }, 'a second time there is nothing left');
});

test('two things of different kinds under one id are two rows', (t) => {
  const store = freshStore(t);
  tell(store, { type: 'thought', itemId: 'x', add: 'a' }, says('x', 'b'), says('x', 'c'), { type: 'thought', itemId: 'x', add: 'd' });
  assert.deepEqual(rows(store).map((item) => [item.itemId, item.kind, (item.body as { text: string }).text]), [['x', 'thought', 'ad'], ['words:x', 'words', 'bc']]);
});

test('listeners hear of rows and lines after the commit; of a token only the growth', (t) => {
  const store = freshStore(t);
  const heard: Change[] = [];
  store.onChange((change) => {
    assert.equal(rows(store).length > 0, true, 'it is in the file already');
    heard.push(change);
  });
  tell(store, began(), says('w1', 'a'));
  tell(store, says('w1', 'b'));
  assert.deepEqual(heard.map(({ chats, rows: changed }) => ({ chats, rows: changed })), [
    { chats: ['c'], rows: [{ chatId: 'c', epoch: 0, itemIds: ['t1', 'w1'], grown: [] }] },
    { chats: [], rows: [{ chatId: 'c', epoch: 0, itemIds: [], grown: [{ itemId: 'w1', at: 1, add: 'b' }] }] },
  ]);
});

test('what the agent does stands in the line of the chat until it is done', (t) => {
  const store = freshStore(t);
  const doing = () => store.chats.get('c')!.doing;
  tell(store, began(), act('a1', 'running', { act: { kind: 'run', command: 'npm test', note: 'Run the tests' } }));
  assert.deepEqual(doing(), { kind: 'run', text: 'Run the tests' });
  tell(store, act('a2', 'running', { act: { kind: 'read', path: 'a.ts' }, parent: 'h1' }));
  assert.deepEqual(doing(), { kind: 'run', text: 'Run the tests' }, 'a helper does not speak for the chat');
  tell(store, act('a1', 'ok'));
  assert.equal(doing(), null);
});

test('the line says that an answer is being written, once, and not of thoughts, acts and helpers', (t) => {
  const store = freshStore(t);
  const now = () => store.chats.lines()[0]!.writing;
  tell(store, began(), { ...says('h1', 'x'), parent: 'a0' } as AgentEvent);
  assert.equal(now(), false);
  tell(store, says('w1', 'a'));
  assert.equal(now(), true);
  let told = 0;
  store.onChange(({ chats }) => { told += chats.length; });
  tell(store, says('w1', 'b'));
  assert.equal(told, 0, 'not with every word');
  tell(store, { type: 'thought', itemId: 't', add: 'Hm' });
  assert.equal(now(), false);
  tell(store, says('w2', 'c'), act('a1', 'running'));
  assert.equal(now(), false);
  tell(store, act('a1', 'ok'), says('w3', 'd'), over());
  assert.equal(now(), false);
});

test('what an event costs does not grow with the chat: the last thousands are as much work as the first', (t) => {
  // Every statement the store prepares, to be asked how many steps it took. Counted in work, not in time: other programs may be busy.
  const prepared = t.mock.method(DatabaseSync.prototype, 'prepare');
  const store = freshStore(t);
  const steps = () => prepared.mock.calls.reduce((sum, { result }) => sum + (result as unknown as { stat(counter: string): number }).stat('vmStep'), 0);
  if (!('stat' in (prepared.mock.calls[0]!.result as object))) return t.skip('this Node cannot count the steps of a statement');
  const events: AgentEvent[] = [];
  for (let turn = 0; events.length < 40_000; turn++) {
    events.push(began(`t${turn}`));
    for (let step = 0; step < 6; step++) {
      for (let piece = 0; piece < 12; piece++) events.push(says(`w${turn}.${step}`, 'twelve small black cats '));
      events.push(act(`a${turn}.${step}`, 'running'), act(`a${turn}.${step}`, 'ok', { output: { text: 'x'.repeat(500) } }));
    }
    events.push({ type: 'used', ...nothing }, over(`t${turn}`));
  }
  const all = numbered(events);
  const work: number[] = [];
  for (let from = 0; from < 40_000; from += 4_000) {
    const before = steps();
    for (let at = from; at < from + 4_000; at += 20) store.foldEvents('c', 0, all.slice(at, at + 20));
    work.push((steps() - before) / 4_000);
  }
  t.diagnostic(`steps for an event, by thousands: ${work.map(Math.round).join(' ')}`);
  assert.equal(store.chats.get('c')!.runnerSeq, 40_000);
  assert.ok(work.at(-1)! < work[1]! * 1.1, 'it grows');
  assert.ok(work.at(-1)! < 200, 'it is much');
});

test('a file on another computer keeps the name it has there, whatever lies under that name on this one', (t) => {
  const store = freshStore(t);
  const [there, link] = [mkdtempSync(path.join(realpathSync(tmpdir()), 'ct-name-')), path.join(tmpdir(), `ct-link-${process.pid}`)];
  symlinkSync(there, link);
  t.after(() => { rmSync(link); rmSync(there, { recursive: true }); });
  const projectId = 'abcdefghijkl~p';
  store.projects.add({ id: projectId, name: 'far', path: '/nothing', missing: false, far: '/home/x' });
  addChat(store, 'far', { projectId });
  const acts = [{ kind: 'read' as const, path: `${link}/a.ts` }, { kind: 'change' as const, files: [{ path: `${link}/a.ts`, how: 'edit' as const }] }];
  tell(store, act('mine', 'ok', { act: acts[0]! }));
  assert.equal((row(store, 'mine', 'act').body.act as { path: string }).path, `${there}/a.ts`);
  const { epoch } = store.chats.get('far')!;
  store.foldEvents('far', epoch, numbered(acts.map((one, at) => act(`a${at}`, 'ok', { act: one }))));
  assert.deepEqual(store.rowsOf('far', ['a0', 'a1']).map((item) => item.kind === 'act' && item.body.act), acts);
});
