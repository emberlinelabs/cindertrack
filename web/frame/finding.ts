import { useKept } from './kept.ts';

/** Whether the finder is open: a button, the key and the finder itself all ask here. */
export const useFinding = (): [boolean, (isOpen: boolean) => void] => useKept('finding', false);

/** The finder was opened to choose a second chat: what is chosen stands beside the one that is open. */
export const useFindsSecond = (): [boolean, (is: boolean) => void] => useKept('finds-second', false);
