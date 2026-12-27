import { expect, test } from 'vitest';
import { entryReader } from '../../chat/entries.ts';
import { writer } from '../../chat/tests/rows.ts';
import { turnReader } from '../../chat/turns.ts';
import { courseOf } from '../course.ts';

/** A turn with two sub agents, the first with one of its own. */
function chat(state: 'running' | 'ok' | 'failed' | 'lost' = 'ok', output?: { text: string }, how: 'running' | 'done' | 'stopped' | 'lost' = 'running') {
  const it = writer();
  it.turn({ how });
  it.asks('Look at it all');
  const first = it.does({ kind: 'helper', title: 'Read the docs', wish: 'Read all of docs/', model: 'haiku' }, state, output);
  const second = it.does({ kind: 'helper', title: 'Read the code' }, 'running');
  return { it, first, second, of: (id = first.itemId, background = false) => courseOf(it.rows, id, background)! };
}
const drawn = (rows: Parameters<ReturnType<typeof turnReader>>[0]) => entryReader()(turnReader(true)(rows), {});

test('the course of a sub agent is a turn of its own: what it was asked, and only what it did, those it called folded in', () => {
  const { it, first, second, of } = chat('running');
  it.says('Mine', { parent: first.itemId });
  it.says('Of the other', { parent: second.itemId });
  const inner = it.does({ kind: 'helper', title: 'Deep' }, 'ok', undefined, { parent: first.itemId });
  it.says('Of the inner one', { parent: inner.itemId });
  it.says('Of the main agent');
  const { act, rows, how, beside, caller } = of();
  expect([act.itemId, how, caller]).toEqual([first.itemId, 'running', null]);
  expect(beside.map(({ itemId }) => itemId)).toEqual([first.itemId, second.itemId]);
  expect(rows.flatMap((row) => (row.kind === 'words' ? [row.body.text] : []))).toEqual(['Read all of docs/', 'Mine', 'Of the inner one']);
  expect(drawn(rows).map(({ kind }) => kind)).toEqual(['head', 'row', 'helper']);

  const deep = of(inner.itemId);
  expect([deep.caller?.itemId, deep.how, deep.beside.length]).toEqual([first.itemId, 'done', 1]);
  expect(drawn(deep.rows).map(({ kind }) => kind)).toEqual(['row', 'tools']);
});

test('what does not change stays the same row, however much comes beside it', () => {
  const { it, first, of } = chat();
  it.says('Mine', { parent: first.itemId });
  const before = of().rows;
  it.says('Of the main agent');
  const after = of().rows;
  expect(after).toHaveLength(before.length);
  expect(after.every((row, at) => row === before[at])).toBe(true);
});

test('how it ended is told as it was: well, failed with its reason, stopped with its chat, or cut off', () => {
  const end = (...its: Parameters<typeof chat>) => {
    const { how, rows } = chat(...its).of();
    return [how, rows[0]!.kind === 'turn' && rows[0]!.body.error?.text];
  };
  expect(end('ok')).toEqual(['done', undefined]);
  expect(end('failed', { text: 'No such model' })).toEqual(['failed', 'No such model']);
  expect(end('lost', undefined, 'stopped')).toEqual(['stopped', undefined]);
  expect(end('lost', undefined, 'lost')).toEqual(['lost', undefined]);
  // The answer to the launch alone is no end.
  expect(chat('ok').of(undefined, true).how).toBe('running');
});

test('of one that told nothing but its end that end is its answer; with words of its own it does not stand twice', () => {
  const { it, first, of } = chat('ok', { text: 'All fine' });
  const texts = () => of().rows.flatMap((row) => (row.kind === 'words' && row.body.who === 'agent' ? [row.body.text] : []));
  expect([texts(), of().isBare]).toEqual([['All fine'], true]);
  it.says('All fine', { parent: first.itemId });
  expect([texts(), of().isBare]).toEqual([['All fine'], false]);
});

test('no sub agent: nothing of that name, or another act', () => {
  const { it } = chat();
  const read = it.does({ kind: 'read', path: 'a.ts' });
  expect([courseOf(it.rows, 'none', false), courseOf(it.rows, read.itemId, false)]).toEqual([null, null]);
});
