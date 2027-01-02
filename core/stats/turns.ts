import type { Turns } from '../../protocol/stats.ts';
import type { Store } from '../store/open.ts';
import { askedOf, withTurns } from './flow.ts';

/** What each turn of a chat was asked for and what it did to files. Null: there is no such chat. */
export function turnsOf(store: Store, chatId: string): Turns | null {
  if (!store.chats.get(chatId)) return null;
  const all = store.stats.turnsOf([chatId]);
  const written = store.stats.written(chatId);
  const asked = askedOf(written, all);
  // The first one of each stays: from there on the chat can go back.
  const firsts = new Map(withTurns(written, all).toReversed().map(({ one, id }) => [id, one.itemId]));
  const changes = Map.groupBy(store.stats.changes(chatId), ({ turnId }) => turnId);
  return {
    turns: all.map(({ id, from, to, how, counts }) => ({
      id, itemId: firsts.get(id) ?? null, asked: null, ...asked.get(id), at: from, to, how,
      changes: (changes.get(id) ?? []).flatMap((act) => act.changes), ...(counts && { counts }),
    })),
  };
}
