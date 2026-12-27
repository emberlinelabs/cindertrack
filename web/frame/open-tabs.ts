import { useSyncExternalStore } from 'react';
import type { PanelView } from './place.ts';

/** A page of the panel that was opened with "+", beside those that are always there. */
export interface OpenTab { view: PanelView; path?: string }
export interface ClosedTab extends OpenTab { /** When. */ at: number }

const mostChats = 100;
/** So many of a chat can be brought back. */
const mostClosed = 20;

/** On this device, for each chat; those that were changed last. */
function listsOf<T extends OpenTab>(storedAs: string) {
  const none: T[] = [];
  const listeners = new Set<() => void>();
  let all: [chatId: string, tabs: T[]][] | undefined;

  function read(): NonNullable<typeof all> {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(storedAs) ?? '[]');
      return Array.isArray(kept) ? kept : [];
    } catch {
      return [];
    }
  }
  const of = (chatId: string): T[] => (all ??= read()).find(([id]) => id === chatId)?.[1] ?? none;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    of,
    keep(chatId: string, tabs: T[]): void {
      all = [[chatId, tabs] as [string, T[]], ...(all ??= read()).filter(([id]) => id !== chatId)].filter(([, some]) => some.length > 0).slice(0, mostChats);
      try {
        localStorage.setItem(storedAs, JSON.stringify(all));
      } catch {
        // Full or forbidden: then they stay as long as the page.
      }
      for (const listener of listeners) listener();
    },
    use: (chatId: string): T[] => useSyncExternalStore(subscribe, () => of(chatId)),
  };
}
const open = listsOf<OpenTab>('cindertrack.open-tabs');
const closed = listsOf<ClosedTab>('cindertrack.closed-tabs');
export const tabsOfChat = open.of;
export const useOpenTabs = open.use;
/** The one closed last first. */
export const closedOfChat = closed.of;
export const useClosedTabs = closed.use;

/** Where in its file one is belongs to the visit, not to the tab. */
const bare = ({ view, path }: OpenTab) => (view === 'files' ? path?.replace(/:\d+(?::\d+)?$/, '') : path);
export const isSame = (one: OpenTab, other: OpenTab): boolean => one.view === other.view && bare(one) === bare(other);

export function openTab(chatId: string, { view, path }: OpenTab): void {
  const tab: OpenTab = { view, ...(path && { path: bare({ view, path }) }) };
  const tabs = tabsOfChat(chatId);
  if (!tabs.some((one) => isSame(one, tab))) open.keep(chatId, [...tabs, tab]);
  // It is there again, whichever way it came.
  const gone = closedOfChat(chatId);
  if (gone.some((one) => isSame(one, tab))) closed.keep(chatId, gone.filter((one) => !isSame(one, tab)));
}
/** `forGood`: what it showed is gone, so nobody can want it back. */
export function closeTab(chatId: string, tab: OpenTab, { forGood = false } = {}): void {
  const tabs = tabsOfChat(chatId);
  const its = tabs.find((one) => isSame(one, tab));
  if (!its) return;
  open.keep(chatId, tabs.filter((one) => one !== its));
  if (!forGood) closed.keep(chatId, [{ ...its, at: Date.now() }, ...closedOfChat(chatId).filter((one) => !isSame(one, its))].slice(0, mostClosed));
}
