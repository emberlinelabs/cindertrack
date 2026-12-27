import { useSyncExternalStore } from 'react';

/** The chats that are marked to do something with all of them. They stay so while one looks at a chat; a reload forgets them. */
let marked: ReadonlySet<string> = new Set();
/** The one that was pressed last: with Shift all up to the next one go along. */
let from: string | null = null;
let shown: string[] = [];
const listeners = new Set<() => void>();

function become(next: ReadonlySet<string>): void {
  marked = next;
  if (next.size === 0) from = null;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useMarked = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => marked);
export const useIsMarked = (chatId: string): boolean => useSyncExternalStore(subscribe, () => marked.has(chatId));
export const isMarking = (): boolean => marked.size > 0;
export const unmarkAll = (): void => { if (marked.size > 0) become(new Set()); };

/** The chats of the list as they stand, from top to bottom. What is not among them any more is not marked either. */
export function showsChats(ids: string[]): void {
  shown = ids;
  const left = [...marked].filter((id) => ids.includes(id));
  if (left.length < marked.size) become(new Set(left));
}

/** The one that stands so far down in the list, from 0. */
export const chatAt = (place: number): string | undefined => shown[place];
/** The one under or over this one; of one that is not in the list, the first. */
export const chatBeside = (chatId: string | null, by: 1 | -1): string | undefined => {
  const at = chatId === null ? -1 : shown.indexOf(chatId);
  return at < 0 ? shown[0] : shown[at + by];
};

/** `isRange`: all from the last one to this one. `open`: where that begins when nothing is marked yet. */
export function mark(chatId: string, isRange = false, open: string | null = null): void {
  const [start, end] = [shown.indexOf(from ?? open ?? chatId), shown.indexOf(chatId)];
  const next = new Set(marked);
  if (isRange && start >= 0 && end >= 0) for (const id of shown.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(id);
  else if (!next.delete(chatId)) next.add(chatId);
  from = chatId;
  become(next);
}
