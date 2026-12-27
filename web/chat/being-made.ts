import { useMemo, useRef } from 'react';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { useSurfacesMade } from '../live/use-store.ts';

/** By the act in which it is written, the screen. */
type Made = ReadonlyMap<string, string>;

/**
 * A screen that is still being written has no act yet, or one that is not over: it stands where its act will be and under the same id, so
 * that nothing is drawn anew when that has come.
 */
export function withMade(rows: Item[], made: Made): Item[] {
  const turn = rows.findLast((row) => row.kind === 'turn');
  if (made.size === 0 || turn?.body.how !== 'running') return rows;
  const mine = new Map(made);
  let isOther = false;
  const all = rows.map((row) => {
    const surfaceId = mine.get(row.itemId);
    if (!surfaceId || row.kind !== 'act') return row;
    mine.delete(row.itemId);
    if (row.body.state !== 'running') return row;
    isOther = true;
    return asMade(row, surfaceId);
  });
  const last = rows.at(-1)!;
  for (const [itemId, surfaceId] of mine) all.push(asMade({ itemId, turnId: turn.itemId, parent: null, at: last.at, firstSeq: last.lastSeq + 1, lastSeq: last.lastSeq + 1 }, surfaceId));
  return isOther || mine.size > 0 ? all : rows;
}

const asMade = ({ itemId, turnId, parent, at, firstSeq, lastSeq }: Omit<ItemOf<'act'>, 'kind' | 'body'>, surface: string): Item => ({
  itemId, turnId, parent, at, firstSeq, lastSeq, kind: 'act', body: { act: { kind: 'other', name: 'surface_put', input: { surface } }, state: 'ok', endedAt: null },
});

export function useWithMade(chatId: string, rows: Item[]): Item[] {
  const told = useSurfacesMade(chatId);
  const last = useRef<Made>(new Map());
  const made = useMemo(() => {
    const [there, writing] = JSON.parse(told) as [string[], [string, string][]];
    // The screen is kept a moment before its act is over: until then it is remembered.
    return (last.current = new Map([...[...last.current].filter(([, id]) => there.includes(id)), ...writing]));
  }, [told]);
  return useMemo(() => withMade(rows, made), [rows, made]);
}
