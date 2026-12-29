import { createContext, use } from 'react';

/** False in the panel of a chat that is not open now: it stays as it was left, and nobody sees it. What looks at files, or brings pictures or letters, rests meanwhile. */
export const OnScreen = createContext(true);
export const useOnScreen = (): boolean => use(OnScreen);

/** True around a chat that stands in the panel of another one, as a subagent does: it is read there, while the one the person is at stays the other. */
export const Beside = createContext(false);
