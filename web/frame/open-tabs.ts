import { useSyncExternalStore } from 'react';
import { pageAt, type PanelWish } from './areas.ts';
import { placeNow, type PanelView, type Place } from './place.ts';
import { projectOfNew } from '../live/not-yet.ts';

/** A page of the panel that was opened with "+", beside those that are always there. */
export interface OpenTab { view: PanelView; path?: string }
export interface ClosedTab extends OpenTab { /** When. */ at: number }

const mostChats = 100;
/** So many of a chat can be brought back. */
const mostClosed = 20;

/** On this device, for each chat; those that were changed last. */
function listsOf<T>(storedAs: string) {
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
      const withThese = (others: NonNullable<typeof all>) => [[chatId, tabs] as [string, T[]], ...others.filter(([id]) => id !== chatId)].filter(([, some]) => some.length > 0).slice(0, mostChats);
      all = withThese((all ??= read()));
      try {
        // Another window may have kept something for its chats meanwhile.
        localStorage.setItem(storedAs, JSON.stringify(withThese(read())));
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

/** Where the panel of a chat was left: whether it is open, and at which page. A list of one; none: nobody was at that chat on this device. */
const panels = listsOf<PanelWish>('cindertrack.panels');
export const panelOf = (chatId: string): PanelWish | undefined => panels.of(chatId)[0];
export const usePanelOf = (chatId: string): PanelWish | undefined => panels.use(chatId)[0];
export const keepPanel = (chatId: string, wish: PanelWish): void => panels.keep(chatId, [wish]);
/** For a chat that is not looked at now: this page stands there when one comes back. */
export function turnPanel(chatId: string, to: Place): void {
  const page = pageAt(to);
  if (page) keepPanel(chatId, { open: true, ...panelOf(chatId), path: undefined, under: undefined, ...page });
}
/** What the page the panel stands at showed is gone: what was there before comes back, and without that the panel shuts. */
export function leavePage(chatId: string): void {
  const { tab, path, under } = panelOf(chatId) ?? {};
  keepPanel(chatId, under && (under.tab !== tab || under.path !== path) ? under : { open: false, tab: 'changes' });
}
const begunAs = new Map<string, string>();
/** What a chat was called before it was there. */
export const nameBefore = (chatId: string): string | undefined => begunAs.get(chatId);
/** Another chat is on its way under that name: what stands beside it now is its own. */
export const isNameOfNext = (name: string): void => begunAs.forEach((its, chatId) => { if (its === name) begunAs.delete(chatId); });
/** A chat that was begun beside an open panel goes on with that panel. */
export function takePanelAlong(chatId: string): void {
  const place = placeNow();
  if (!('chatId' in place) || projectOfNew(place.chatId) === null) return;
  begunAs.set(chatId, place.chatId);
  const left = panelOf(place.chatId);
  if (left) keepPanel(chatId, left);
}

/** The one closed last first. */
export const closedOfChat = closed.of;
export const useClosedTabs = closed.use;

/** Where in its file one is belongs to the visit, not to the tab. */
const bare = ({ view, path }: OpenTab) => (view === 'files' ? path?.replace(/:\d+(?::\d+)?$/, '') : path);
/** Subagents have one tab, which turns from one to the next. */
export const isSame = (one: OpenTab, other: OpenTab): boolean => one.view === other.view && (one.view === 'agent' || bare(one) === bare(other));

export function openTab(chatId: string, { view, path }: OpenTab): void {
  const tab: OpenTab = { view, ...(path && { path: bare({ view, path }) }) };
  const tabs = tabsOfChat(chatId);
  const its = tabs.find((one) => isSame(one, tab));
  if (!its) open.keep(chatId, [...tabs, tab]);
  else if (its.path !== tab.path) open.keep(chatId, tabs.map((one) => (one === its ? tab : one)));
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
