import type { Answer } from '../../protocol/events.ts';
import type { Store } from '../store/open.ts';
import { refuse } from './refuse.ts';

/**
 * Writes down the answer to a question of the core itself (`asks.put`), which no agent waits for. False: the same press came a second time, after the
 * line broke, and nothing is left to do. To be called within the transaction that does what the answer says.
 */
export function takeAnswer(store: Store, chatId: string, askId: string, given: Answer, by: string, at: number): boolean {
  const { first, ask } = store.asks.answer(chatId, askId, given, by, at);
  if (first) {
    store.asks.settle(chatId, askId);
    return true;
  }
  if (ask?.state === 'answered' && ask.by === by && JSON.stringify(ask.answer) === JSON.stringify(given)) return false;
  return refuse(ask?.state === 'answered' ? 'already-answered' : 'ask-gone', ask?.state === 'answered' ? 'Somebody else was first.' : 'This is not asked any more.');
}
