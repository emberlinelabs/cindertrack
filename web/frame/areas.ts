import { goalsStandInTalk, tabsOf } from '../layouts/places.ts';
import type { Layout } from './look.ts';
import { panelViews, type PanelView, type Place } from './place.ts';

/** `narrow`: the panel has no room beside the talk and is a drawer. `phone`: one area at a time. */
export type Width = 'phone' | 'narrow' | 'wide';
export type Tab = 'goals' | PanelView;
export interface PanelWish { open: boolean; tab: Tab }
/** A screen an agent made is there only while one looks at it: the panel does not come back to it by itself. */
export type Page = Tab | 'surface';

export interface Areas {
  /** The chat all of it is about. */
  chatId: string | null;
  /** The page of the panel; null: there is no panel. */
  tab: Page | null;
  /** What a phone shows. */
  front: 'list' | 'talk' | 'panel';
}

/** What stands where. `goalChatId`, `surfaceChatId`: the chat of the goal or the screen, if one is open; `wish`: whether this device keeps the panel open, and where it was left; `hasGoals`: without one that page does not open by itself. */
export function areasOf(place: Place, { width, layout, wish, goalChatId, surfaceChatId = null, hasGoals }: { width: Width; layout: Layout; wish: PanelWish; goalChatId: string | null; surfaceChatId?: string | null; hasGoals(chatId: string): boolean }): Areas {
  const chatId = place.view === 'goal' ? goalChatId : place.view === 'surface' ? surfaceChatId : 'chatId' in place ? place.chatId : null;
  const ofGoals = place.view === 'goal' || place.view === 'goals';
  const asked = ofGoals ? (goalsStandInTalk[layout] && width !== 'phone' ? null : 'goals') : place.view === 'surface' ? (chatId ? 'surface' : null) : (panelViews.find((one) => one === place.view) ?? null);
  const left = tabsOf[layout].includes(wish.tab) ? wish.tab : tabsOf[layout][0]!;
  const tab = asked ?? (width === 'wide' && chatId && wish.open && (left !== 'goals' || hasGoals(chatId)) ? left : null);
  const front = place.view === 'list' || (place.view === 'settings' && !place.page) ? 'list' : tab ? 'panel' : 'talk';
  return { chatId, tab, front };
}

export const placeOfTab = (tab: Tab, chatId: string): Place => ({ view: tab, chatId });
