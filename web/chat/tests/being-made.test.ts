import { expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { withMade } from '../being-made.ts';
import { entryReader } from '../entries.ts';
import { turnReader } from '../turns.ts';

const place = (itemId: string, seq: number) => ({ itemId, firstSeq: seq, lastSeq: seq, at: seq, turnId: 't', parent: null });
const turn = (how: 'running' | 'stopped'): Item => ({ ...place('t', 1), turnId: null, kind: 'turn', body: { woken: false, endedAt: null, how, used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 } } });
const read: Item = { ...place('r', 2), kind: 'act', body: { act: { kind: 'read', path: 'a' }, state: 'ok', endedAt: 2 } };
const put = (state: 'running' | 'ok' | 'refused'): Item => ({ ...place('call', 3), kind: 'act', body: { act: { kind: 'other', name: 'mcp__cindertrack__surface_put', input: { title: 'x' } }, state, endedAt: null, ...(state === 'ok' && { output: { text: '{"surface":"abcdefabcdef","version":1}' } }) } });
const made = new Map([['call', 'abcdefabcdef']]);
const shown = (rows: Item[]) => entryReader()(turnReader(false)(withMade(rows, made)), {}).filter(({ kind }) => kind === 'surface').map((entry) => [entry.id, entry.kind === 'surface' && entry.surfaceId]);

test('a screen stands in one place under one name from its first piece to its end', () => {
  const at = [['call', 'abcdefabcdef']];
  expect(shown([turn('running'), read])).toEqual(at);
  expect(shown([turn('running'), read, put('running')])).toEqual(at);
  expect(shown([turn('running'), read, put('ok')])).toEqual(at);
});

test('of one that was refused, or whose turn is over, nothing is left, and rows without one are the same', () => {
  expect(shown([turn('running'), read, put('refused')])).toEqual([]);
  expect(shown([turn('stopped'), read])).toEqual([]);
  const rows = [turn('running'), read, put('ok')];
  expect(withMade(rows, made)).toBe(rows);
  expect(withMade(rows, new Map())).toBe(rows);
});
