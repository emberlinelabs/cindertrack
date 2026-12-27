import { machineOf } from '../../protocol/machines.ts';
import type { Change, Ports } from '../live/ports.ts';
import { goalNews, newsOf, type Matter } from './when.ts';

interface NewsPorts {
  ports: Pick<Ports, 'lists' | 'rowsOf' | 'onChange'>;
  /** Whether the end of a turn there is news too. */
  wantsDone(chatId: string): boolean;
  hear(found: Matter[]): void;
  /** A turn of this chat ended in another way than by being done. */
  ended?(chatId: string): void;
}

/** Tells what of each change a person should hear of. Gives back what ends it. */
export function listenForNews({ ports, wantsDone, hear, ended }: NewsPorts): () => void {
  const lines = ports.lists();
  const chats = new Map(lines.chats.map((chat) => [chat.id, chat]));
  const goals = new Map(lines.goals.map((goal) => [goal.id, goal]));
  /** Then it is not done: their ends set it going again. */
  const hasHelpers = (chatId: string) => [...chats.values()].some(({ parentChatId, helper }) => parentChatId === chatId && helper && helper.state !== 'ended');

  function newsIn(change: Change): Matter[] {
    const at = Date.now();
    const now = ports.lists({ projects: [], chats: change.chats, goals: change.goals, surfaces: [] });
    const found: Matter[] = [];
    for (const chat of now.chats) {
      const was = chats.get(chat.id);
      chats.set(chat.id, chat);
      // While it works its rows change many times a second, and none of them is news.
      const changed = chat.state === 'working' ? [] : change.rows.filter((rows) => rows.chatId === chat.id).flatMap((rows) => rows.itemIds);
      const rows = changed.length > 0 ? ports.rowsOf(chat.id, changed) : [];
      found.push(...newsOf({ was, now: chat, rows, isFar: machineOf(chat.id) !== null, wantsDone: wantsDone(chat.id) && !hasHelpers(chat.id), at }));
      if (rows.some((row) => row.kind === 'turn' && row.body.endedAt !== null && row.body.how !== 'done')) ended?.(chat.id);
    }
    for (const goal of now.goals) {
      found.push(...goalNews(goals.get(goal.id), goal, at));
      goals.set(goal.id, goal);
    }
    return found;
  }
  return ports.onChange((change) => {
    if (change.chats.length + change.goals.length === 0) return;
    const found = newsIn(change);
    if (found.length > 0) hear(found);
  });
}
