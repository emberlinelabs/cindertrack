import { createContext, use } from 'react';

/** False in the panel of a chat that is not open now: it stays as it was left, and nobody sees it. What looks at files, or brings pictures or letters, rests meanwhile. */
export const OnScreen = createContext(true);
export const useOnScreen = (): boolean => use(OnScreen);
