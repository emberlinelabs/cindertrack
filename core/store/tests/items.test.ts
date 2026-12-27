import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import type { Item } from '../../../protocol/items.ts';
import { changedAfter, openAsksBefore, placedBefore } from '../items.ts';
import { openStore } from '../open.ts';
import { addChat, began, freshFile, freshStore, numbered, over, rows, says, tell } from './help.ts';

const many = (count: number, text = 'x') => Array.from({ length: count }, (_, index) => says(`w${index}`, text));
const ids = (items: { itemId: string }[]) => items.map((item) => item.itemId);

test('rowsSince: 200 rows come as rows, 201 as a reset with the last 60', (t) => {
  const store = freshStore(t);
  const { cursor } = store.rowsSince('c', null);
  tell(store, ...many(200));
  const all = store.rowsSince('c', cursor);
  assert.deepEqual([all.reset, all.items.length, all.cursor], [false, 200, { epoch: 0, seq: 200 }]);

  tell(store, says('one more', 'x'));
  const last = store.rowsSince('c', cursor);
  assert.deepEqual([last.reset, last.items.length, last.items[0]!.itemId, last.items[59]!.itemId], [true, 60, 'w141', 'one more']);
});

test('rowsSince: over 512 KB is a reset, however few rows', (t) => {
  const store = freshStore(t);
  const { cursor } = store.rowsSince('c', null);
  tell(store, ...many(3, 'x'.repeat(170_000)));
  assert.equal(store.rowsSince('c', cursor).reset, false);
  tell(store, says('big', 'x'.repeat(20_000)));
  assert.equal(store.rowsSince('c', cursor).reset, true);
});

test('rowsSince gives only what changed, at its place, and nothing when nothing did', (t) => {
  const store = freshStore(t);
  tell(store, ...many(5));
  const { cursor } = store.rowsSince('c', null);
  assert.deepEqual(store.rowsSince('c', cursor), { reset: false, items: [], cursor });
  tell(store, says('w3', 'y'), says('w1', 'y'));
  assert.deepEqual(ids(store.rowsSince('c', cursor).items), ['w1', 'w3']);
});

test('rowsSince with an older epoch resets, and so do no cursor and one from the future', (t) => {
  const store = freshStore(t);
  tell(store, ...many(3));
  const { cursor } = store.rowsSince('c', { epoch: 0, seq: 0 });
  store.rewind('c', 'w1');
  assert.deepEqual([store.rowsSince('c', cursor).reset, ids(store.rowsSince('c', cursor).items)], [true, ['w0']]);
  assert.equal(store.rowsSince('c', null).reset, true);
  assert.equal(store.rowsSince('c', { epoch: 1, seq: 99 }).reset, true);
  assert.throws(() => store.rowsSince('nobody', null), /no chat nobody/);
});

test('olderRows: the rows before a place, oldest first, and whether there are more', (t) => {
  const store = freshStore(t);
  tell(store, ...many(5));
  const page = store.olderRows('c', 5, 3);
  assert.deepEqual([ids(page.items), page.more, page.epoch], [['w1', 'w2', 'w3'], true, 0]);
  assert.deepEqual([ids(store.olderRows('c', 2, 3).items), store.olderRows('c', 2, 3).more], [['w0'], false]);
});

test('the last page brings the questions still open that are older, behind its rows', (t) => {
  const store = freshStore(t);
  const asks = (askId: string): AgentEvent => ({ type: 'ask', askId, ask: { kind: 'plan', text: askId } });
  tell(store, began(), asks('old'), asks('answered'), says('w', 'x'));
  store.asks.answer('c', 'answered', { kind: 'plan', agreed: true }, 'd', 1);
  tell(store, ...many(70), asks('new'));
  const open = (items: Item[]) => items.flatMap((item) => (item.kind === 'ask' && item.body.state === 'open' ? [item.body.askId] : []));
  for (const { items } of [store.rowsSince('c', null), store.olderRows('c', null, 60)]) {
    assert.deepEqual([items.length, items[0]!.itemId, open(items)], [61, 'w11', ['new', 'old']]);
  }
  assert.deepEqual(open(store.olderRows('c', Number.MAX_SAFE_INTEGER, 60).items), ['new'], 'a page that goes on from a place holds only what stands there');
  assert.deepEqual(open(store.olderRows('c', null, 200).items), ['old', 'new'], 'none twice');
});

test('rewind keeps the rows before the item, raises the epoch, and leaves what was taken back in the file, each row once', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  t.after(() => store.close());
  addChat(store);
  store.beginRun('c', 'run-1');
  const person = (itemId: string): AgentEvent => ({ type: 'words', itemId, who: 'person', full: itemId });
  tell(store, began('t1'), person('m1'), says('w1', 'one'), over('t1'), began('t2'), person('m2'), says('w2', 'two'), over('t2'));
  const kept = rows(store).slice(0, 3);
  const cursor = store.rewind('c', 'm2');
  assert.deepEqual(cursor, { epoch: 1, seq: store.chats.get('c')!.seq });
  assert.deepEqual(rows(store), kept, 'the turn that began with the message goes with it');

  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare('SELECT epoch, count(*) AS n FROM items GROUP BY epoch').all().map(({ epoch, n }) => [epoch, n]), [[0, 3], [1, 3]]);
  assert.deepEqual([store.findWords('one', 9).length, store.findWords('two', 9).length], [1, 0]);

  tell(store, says('w3', 'three'));
  assert.ok(rows(store).at(-1)!.firstSeq > cursor.seq);
  assert.deepEqual(ids(rows(store)), ['t1', 'm1', 'w1', 'w3']);
  assert.throws(() => store.rewind('c', 'w2'), /has no row w2/);
});

test('rewind within a turn ends what is open; what the old runner still says is left out', (t) => {
  const store = freshStore(t);
  tell(store, began(), { type: 'act', itemId: 'a1', act: { kind: 'run', command: 'ls' }, state: 'running' }, { type: 'ask', askId: 'q1', ask: { kind: 'plan', text: '' } }, says('w1', 'x'));
  store.rewind('c', 'w1');
  assert.deepEqual(rows(store).map(({ kind, body }) => [kind, 'how' in body ? body.how : 'state' in body ? body.state : null]), [['turn', 'stopped'], ['act', 'lost'], ['ask', 'gone']]);
  assert.deepEqual([store.chats.get('c')!.state, store.asks.listOpen()], ['resting', []]);
  const before = store.chats.get('c');
  assert.deepEqual(store.foldEvents('c', 0, numbered([says('late', 'x')], 5)), { items: [], grown: [], chat: {}, native: [] });
  assert.deepEqual(store.chats.get('c'), before);
});

test('with 50,000 rows both ways of reading use their index', (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  t.after(() => store.close());
  addChat(store);
  store.beginRun('c', 'run-1');
  tell(store, ...many(50_000));
  const db = new DatabaseSync(file, { readOnly: true });
  t.after(() => db.close());
  const plan = (sql: string) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('c', 0, 100, 60).map((step) => step.detail);
  assert.deepEqual(plan(changedAfter), ['SEARCH items USING INDEX items_by_change (chat_id=? AND epoch=? AND last_seq>?)']);
  assert.deepEqual(plan(placedBefore), ['SEARCH items USING INDEX items_by_place (chat_id=? AND epoch=? AND first_seq<?)']);
  assert.deepEqual(db.prepare(`EXPLAIN QUERY PLAN ${openAsksBefore}`).all('c', 0, 100).map((step) => step.detail)[0], 'SEARCH items USING INDEX items_open (chat_id=? AND epoch=? AND kind=?)');
  assert.equal(store.olderRows('c', 25_000, 60).items.length, 60);
});

test('words are found once their turn is over, without accents, in the epoch that counts', (t) => {
  const store = freshStore(t);
  const found = (text: string) => ids(store.findWords(text, 10));
  tell(store, says('w0', 'Đường về nhà'), began());
  tell(store, says('w1', 'Con mèo '), says('w1', 'đen'));
  assert.deepEqual([found('duong nha'), found('mèo')], [['w0'], []]);
  tell(store, over());
  assert.deepEqual([found('meo den'), found('mèo tr'), found('"me* OR')], [['w1'], [], []]);
  tell(store, { type: 'words', itemId: 'w1', who: 'agent', full: 'Con chó' });
  assert.deepEqual([found('mèo'), found('ch'), found('  '), found('\0ch\0')], [[], ['w1'], [], ['w1']]);
  store.rewind('c', 'w1');
  assert.deepEqual([found('duong'), found('chó')], [['w0'], []]);
});
