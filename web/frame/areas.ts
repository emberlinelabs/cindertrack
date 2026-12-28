import { goalsStandInTalk, tabsOf } from '../layouts/places.ts';
import type { Layout } from './look.ts';
import { panelViews, type PanelView, type Place } from './place.ts';

/** `narrow`: the panel has no room beside the talk and is a drawer. `phone`: one area at a time. */
export type Width = 'phone' | 'narrow' | 'wide';
export type Tab = 'goals' | PanelView;
export type Page = Tab | 'surface';
/** What the panel shows; `path`: which file, shell, goal or screen. */
export interface PanelPage { tab: Page; path?: string }
export interface PanelWish extends PanelPage {
  /** Beside the talk, where there is room for it. */
  open: boolean;
  /** Over the talk, where there is none. */
  drawer?: true;
  /** It takes the room of the talk too. */
  wide?: true;
  /** What stood there before an address led to this page: a step back within the chat brings it again. */
  under?: PanelWish;
}

export interface Areas {
  /** The chat all of it is about. */
  chatId: string | null;
  /** The page of the panel; null: there is no panel. */
  tab: Page | null;
  /** Where that page is: the address, or what was left there. */
  beside: Place | null;
  /** What a phone shows. */
  front: 'list' | 'talk' | 'panel';
}

/** The chat a place is about. `goalChatId`, `surfaceChatId`: that of the goal or the screen, if one is open. */
export const chatOf = (place: Place, goalChatId: string | null, surfaceChatId: string | null): string | null =>
  place.view === 'goal' ? goalChatId : place.view === 'surface' ? surfaceChatId : 'chatId' in place ? place.chatId : null;

/** The page the panel was left at. Goals are none where they stand in the talk. */
export const pageLeft = ({ tab, path }: PanelPage, layout: Layout): PanelPage => (tab === 'goals' && !tabsOf[layout].includes(tab) ? { tab: tabsOf[layout][0]! } : { tab, ...(path && { path }) });

/** What stands where. `wish`: whether the panel of this chat is open, and where it was left; `hasGoals`: without one that page does not open by itself. */
export function areasOf(place: Place, { width, layout, wish, goalChatId, surfaceChatId = null, hasGoals }: { width: Width; layout: Layout; wish: PanelWish; goalChatId: string | null; surfaceChatId?: string | null; hasGoals(chatId: string): boolean }): Areas {
  const chatId = chatOf(place, goalChatId, surfaceChatId);
  const ofGoals = place.view === 'goal' || place.view === 'goals';
  const asked = ofGoals ? (goalsStandInTalk[layout] && width !== 'phone' ? null : 'goals') : place.view === 'surface' ? (chatId ? 'surface' : null) : (panelViews.find((one) => one === place.view) ?? null);
  const left = pageLeft(wish, layout);
  const isLeftOpen = width === 'wide' ? wish.open : width === 'narrow' && wish.drawer === true;
  const tab = asked ?? (chatId && isLeftOpen && (left.tab !== 'goals' || hasGoals(chatId)) ? left.tab : null);
  const beside = asked ? place : tab && placeOfPage(left, chatId!);
  const front = place.view === 'list' || (place.view === 'settings' && !place.page) ? 'list' : tab ? 'panel' : 'talk';
  return { chatId, tab, beside, front };
}

export function placeOfPage({ tab, path }: PanelPage, chatId: string): Place {
  if (tab === 'surface') return { view: tab, surfaceId: path ?? '' };
  if (tab === 'goals') return path ? { view: 'goal', goalId: path } : { view: tab, chatId };
  return { view: tab, chatId, ...(path && { path }) };
}
/** The other way round. Null: no page of the panel stands there. */
export function pageAt(place: Place): PanelPage | null {
  if (place.view === 'goal') return { tab: 'goals', path: place.goalId };
  if (place.view === 'goals') return { tab: 'goals' };
  if (place.view === 'surface') return { tab: 'surface', path: place.surfaceId };
  const tab = panelViews.find((one) => one === place.view);
  // The browser is one page, whatever file a link brought to it.
  return tab ? { tab, ...('path' in place && place.path && tab !== 'browser' && { path: place.path }) } : null;
}
