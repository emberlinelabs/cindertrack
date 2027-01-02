import { expect, test } from 'vitest';
import type { Item } from '../../../protocol/items.ts';
import { spentIn } from '../spent.ts';

const act = (itemId: string, kind: string, at: number, endedAt: number | null, more: object = {}): Item =>
  ({ itemId, chatId: 'c', turnId: 't', parent: null, at, kind: 'act', body: { act: { kind }, state: 'ok', endedAt, ...more } }) as unknown as Item;

test('two tools at once count once, what the person was waited for not at all, and the rest is thinking', () => {
  const items = [
    act('a', 'read', 1000, 5000), act('b', 'read', 3000, 7000),
    act('c', 'run', 10_000, 30_000, { state: 'failed' }),
    act('d', 'change', 31_000, null),
    act('e', 'run', 11_000, 29_000, {}), { ...act('f', 'run', 0, 50_000), parent: 'x' } as Item,
  ];
  const { kinds, rest } = spentIn({ items, pauses: [{ from: 20_000, to: 25_000 }] }, 45_000);
  expect(kinds).toEqual([
    { kind: 'run', count: 2, failed: 1, time: 15_000 },
    { kind: 'read', count: 2, failed: 0, time: 6000 },
    { kind: 'change', count: 1, failed: 0, time: 0 },
  ]);
  expect(rest).toBe(24_000);
});
