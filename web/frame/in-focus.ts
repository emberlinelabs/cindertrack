import { createContext, use } from 'react';

/** False in the one of two chats that has not the focus: what a key does is meant for the other. */
export const InFocus = createContext(true);
export const useInFocus = (): boolean => use(InFocus);
