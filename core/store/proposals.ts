import type { Base } from './open.ts';

export interface Proposal {
  id: string;
  title: string;
  prompt: string;
}

/** Work an agent proposes for chats of their own. The person takes it up or drops it. */
export function proposalsOf({ sql, inOne, tell }: Base) {
  return {
    add(chatId: string, { id, title, prompt }: Proposal, at: number): void {
      inOne(() => {
        sql('INSERT INTO proposals (id, chat_id, title, prompt, at) VALUES (?, ?, ?, ?, ?)').run(id, chatId, title, prompt, at);
        tell({ chats: [chatId] });
      });
    },
    open: (chatId: string): Proposal[] => sql('SELECT id, title, prompt FROM proposals WHERE chat_id = ? AND ended_at IS NULL ORDER BY at, id').all(chatId) as unknown as Proposal[],
    /** Taken up, or dropped. */
    end(chatId: string, id: string, at: number): void {
      inOne(() => {
        sql('UPDATE proposals SET ended_at = ? WHERE id = ? AND chat_id = ? AND ended_at IS NULL').run(at, id, chatId);
        tell({ chats: [chatId] });
      });
    },
  };
}
