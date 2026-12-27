import type { BackgroundItem } from '../../protocol/events.ts';

/** Each right under the helper it works for, with how many of these stand over it. One whose helper is not among them stands for itself. */
export function treeOf(items: BackgroundItem[]): { item: BackgroundItem; depth: number }[] {
  const byAct = new Map(items.flatMap((item) => (item.itemId ? [[item.itemId, item] as const] : [])));
  const below = Map.groupBy(items, ({ within }) => (within ? byAct.get(within) : undefined));
  const from = (over: BackgroundItem | undefined, depth: number): { item: BackgroundItem; depth: number }[] =>
    (below.get(over) ?? []).flatMap((item) => [{ item, depth }, ...from(item, depth + 1)]);
  return from(undefined, 0);
}
