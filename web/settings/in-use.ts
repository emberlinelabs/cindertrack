import { useLists } from '../live/use-store.ts';

/** So many agents stand side by side; with more of them only those in use do. */
export const mostSeen = 8;
const mostInUse = 5;

/** All of a few agents; of many, those last chatted with. They keep their order, so that no line jumps. */
export function useInUse<T extends { id: string }>(agents: T[]): T[] {
  const { chats } = useLists();
  if (agents.length <= mostSeen) return agents;
  const last = new Map<string, number>();
  for (const { adapter, changedAt } of chats) last.set(adapter, Math.max(changedAt, last.get(adapter) ?? 0));
  const inUse = new Set(agents.toSorted((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0)).slice(0, mostInUse));
  return agents.filter((one) => inUse.has(one));
}
