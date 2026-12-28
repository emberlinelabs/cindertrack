import { createContext, use, useEffectEvent } from 'react';
import { useOnScreen } from '../live/on-screen.ts';
import { turnPanel } from './open-tabs.ts';
import { go, isTalk, placeNow, type Place } from './place.ts';

/** False in the one of two chats that has not the focus: what a key does is meant for the other. */
export const InFocus = createContext(true);
export function useInFocus(): boolean {
  const isOnScreen = useOnScreen();
  return use(InFocus) && isOnScreen;
}

/** To another page of the panel. Where nobody sees it only this panel turns: the person is at another chat, and stays there. */
export function useTurn(chatId: string): (to: Place, how?: { replace?: boolean }) => void {
  const isOnScreen = useOnScreen();
  // Leafing through the pages is no way one would want to walk back.
  return useEffectEvent((to: Place, how = { replace: !isTalk(placeNow()) }) => (isOnScreen ? go(to, how) : turnPanel(chatId, to)));
}
