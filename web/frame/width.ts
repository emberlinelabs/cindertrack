import { useSyncExternalStore } from 'react';
import type { Width } from './areas.ts';

// The same numbers stand in the styles: a media query cannot read a name.
const phone = matchMedia('(width < 760px)');
const narrow = matchMedia('(width < 1180px)');
/** For two chats side by side. */
export const roomForTwo = matchMedia('(width >= 1100px)');

/** What stands over the talk leaves it no room to be read. */
const low = matchMedia('(height < 720px)');

const all = [phone, narrow, roomForTwo, low];
function subscribe(listener: () => void): () => void {
  for (const query of all) query.addEventListener('change', listener);
  return () => { for (const query of all) query.removeEventListener('change', listener); };
}
/** A finger and no mouse: there is hardly a keyboard with ⌘ either. */
export const isUnderThumb = (): boolean => matchMedia('(pointer: coarse)').matches;
/** For what asks at the moment of a touch; what is drawn asks `useWidth`. */
export const isPhone = (): boolean => phone.matches;
export const useRoomForTwo = (): boolean => useSyncExternalStore(subscribe, () => roomForTwo.matches);
export const useIsLow = (): boolean => useSyncExternalStore(subscribe, () => low.matches);
export const useWidth = (): Width => useSyncExternalStore(subscribe, () => (phone.matches ? 'phone' : narrow.matches ? 'narrow' : 'wide'));
