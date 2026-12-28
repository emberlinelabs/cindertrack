// A goal that is done goes on: what the person writes next begins its next round.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { message, openWorld, until } from '../../chats/tests/world.ts';
import { commit, read, sh } from '../../git/tests/repositories.ts';
import { row } from './row.ts';

test('a goal that landed goes on in a new worktree with all that is there by now, as the same goal, and lands again', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt', 'one more': 'echo more >> one.txt' });
  await r.press('one');
  await r.settled('one');
  const { itemId } = r.w.of(r.chats.one!, 'said').at(-1)!;
  assert.equal(itemId, `goal:${r.goals.one}:1`, 'the line that says it knows of which goal and round');
  commit(r.folder, 'mine', { 'mine.txt': 'mine\n' });
  const chatId = r.chats.one!;
  assert.equal(r.w.line(chatId).folder, r.folder, 'its own folder went with the landing');
  const again = { goalId: r.goals.one!, round: 1 };
  const said = message('one more');
  await r.w.act({ type: 'send', chatId, message: said, again });
  // The line broke, and the page sends it once more; so does another device later, that still sees it done.
  await r.w.act({ type: 'send', chatId, message: said, again });
  const { state, round, title } = r.line('one');
  assert.deepEqual([state, round, title, r.w.line(chatId).cutFrom], ['working', 2, 'one', 'main']);
  const folder = r.worktree('one');
  assert.notEqual(folder, r.folder);
  await until('its turn', () => r.w.said(chatId).filter((one) => one === '> one more').length === 1 && r.w.line(chatId).state === 'resting');
  await assert.rejects(r.w.act({ type: 'send', chatId, message: message('and this'), again }), { code: 'goal-state' });
  assert.deepEqual([read(folder, 'one.txt'), read(folder, 'mine.txt'), sh(r.folder, 'status', '--porcelain')], ['1\nmore\n', 'mine\n', '']);
  assert.match(r.w.startOf(chatId).preface!, /A goal is open: "one"/);
  await r.prove('one');
  await r.press('one');
  assert.equal((await r.settled('one')).state, 'done');
  assert.equal(read(r.folder, 'one.txt'), '1\nmore\n');
});

test('one without a folder of its own goes on where its chat is; one that is open, or beside an open one, does not begin', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { goals } = w.core;
  const { id } = await goals.open({ chatId, title: 'Mend the cart', wish: 'Mend it' });
  const again = { goalId: id, round: 1 };
  const send = (text = 'still broken') => w.act({ type: 'send', chatId, message: message(text), again });
  await assert.rejects(send(), { code: 'goal-state' }, 'it is not over');
  goals.nothing(id);
  const { id: other } = await goals.open({ chatId, title: 'Another', wish: 'Another' });
  await assert.rejects(send(), { code: 'cannot', text: /"Another" of this chat is not over/ });
  goals.nothing(other);
  const elsewhere = await w.begin('hello');
  await w.turns(elsewhere, 1);
  await assert.rejects(w.act({ type: 'send', chatId: elsewhere, message: message('x'), again }), { code: 'goal-state' }, 'it belongs to another chat');
  const { folder } = w.line(chatId);
  await send();
  assert.deepEqual([goals.lines([id])[0]!.state, goals.lines([id])[0]!.round, w.line(chatId).folder], ['working', 2, folder]);
});

test('a core that goes down right after it goes on with the round and the message', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('hello');
  await w.turns(chatId, 1);
  const { id } = await w.core.goals.open({ chatId, title: 'Mend the cart', wish: 'Mend it' });
  w.core.goals.nothing(id);
  await w.act({ type: 'send', chatId, message: message('still broken'), again: { goalId: id, round: 1 } });
  await w.restart();
  await w.turns(chatId, 2);
  assert.deepEqual([w.core.goals.lines([id])[0]!.round, w.said(chatId).filter((one) => one === '> still broken').length], [2, 1]);
});

test('two different words sent for it at once from two pages begin one round, also in a chat that was put away', async (t) => {
  const r = await row(t, { one: 'echo 1 > one.txt' });
  await r.press('one');
  await r.settled('one');
  const chatId = r.chats.one!;
  await r.w.act({ type: 'archive', chatId, archived: true });
  const again = { goalId: r.goals.one!, round: 1 };
  const ends = await Promise.allSettled(['here', 'there'].map((text) => r.w.act({ type: 'send', chatId, message: message(text), again })));
  assert.deepEqual(ends.map(({ status }) => status).toSorted(), ['fulfilled', 'rejected']);
  assert.ok(['busy', 'goal-state'].includes((ends.find(({ status }) => status === 'rejected') as PromiseRejectedResult).reason.code));
  const { state, round } = r.line('one');
  assert.deepEqual([state, round, r.w.line(chatId).archivedAt], ['working', 2, null]);
  assert.equal(sh(r.folder, 'worktree', 'list').trim().split('\n').length, 2, 'and one folder for it');
});
