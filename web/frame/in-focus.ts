import { createContext, use, useCallback, useEffectEvent } from 'react';
import { useOnScreen } from '../live/on-screen.ts';
import { turnPanel } from './open-tabs.ts';
import { go, isTalk, placeNow, type Place } from './place.ts';

/**
 * False in the one of two chats that has not the focus: what a key does is meant for the other. `talk` and `panel`: a subagent stands in the panel
 * beside the talk, and the keys are for the one the hand is at. `covered`: it stands over the talk, which hears none.
 */
export const InFocus = createContext<boolean | 'talk' | 'panel' | 'covered'>(true);
let isAtPanel = false;
/** What was pressed or has got the focus. No state: were the page drawn anew at a focus, Safari would not bring into view what has it. */
export function handIsAt(target: Element | null): void {
  isAtPanel = Boolean(target?.closest('.panel'));
}
export const isHandAtPanel = (): boolean => isAtPanel;

/** To be asked when a key comes. */
export function useInFocus(): () => boolean {
  const isOnScreen = useOnScreen();
  const its = use(InFocus);
  return useCallback(() => isOnScreen && (typeof its === 'boolean' ? its : its !== 'covered' && (its === 'panel') === isAtPanel), [isOnScreen, its]);
}

/** The chat of the subagent that stands in the panel, if one does: what it asks is answered there, and not under the talk as well. */
export const InPanel = createContext<string | null>(null);

/** To another page of the panel. Where nobody sees it only this panel turns: the person is at another chat, and stays there. */
export function useTurn(chatId: string): (to: Place, how?: { replace?: boolean }) => void {
  const isOnScreen = useOnScreen();
  // Leafing through the pages is no way one would want to walk back.
  return useEffectEvent((to: Place, how = { replace: !isTalk(placeNow()) }) => (isOnScreen ? go(to, how) : turnPanel(chatId, to)));
}
