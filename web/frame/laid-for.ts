import { keep, useKept } from './kept.ts';

const key = 'workflow laid for';
/** Opens the workflow of one chat over the page; of a new one by the name of its draft. Null closes it. */
export const layWorkflowOf = (chatId: string | null): void => keep(key, chatId);
/** The chat whose own workflow is open. */
export const useLaidFor = (): string | null => useKept<string | null>(key, null)[0];
