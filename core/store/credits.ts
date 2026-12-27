import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** One run of an agent that a key pays for, in US dollars. It stays when its chat is deleted: the money is spent. */
export interface CreditRun {
  id: string;
  chatId: string;
  adapter: string;
  /** Tells one key from another and gives nothing of it away. */
  keyMark: string;
  at: number;
  model: string | null;
  /** The most it can come to, kept free for it until it has ended. */
  held: number;
  /** The most its next step can cost, which is a part of `held`. */
  step: number;
  spent: number;
  /** Nothing was asked for since `spent` was told. */
  told: boolean;
  /** We have stopped its turn, because no other step fits into `held`. */
  capped: boolean;
  endedAt: number | null;
}

export function creditsOf(base: Base) {
  const { sql, inOne } = base;
  const table = tableOf<CreditRun>(base, 'credit_runs', {
    id: 'plain', chatId: 'plain', adapter: 'plain', keyMark: 'plain', at: 'plain', model: 'plain', held: 'plain', step: 'plain', spent: 'plain', told: 'bool', capped: 'bool', endedAt: 'plain',
  });
  return {
    begin: (run: CreditRun): void => table.add(run),
    change: (id: string, part: Partial<CreditRun>): boolean => table.change(id, part),
    /** The one that runs in this chat. */
    of(chatId: string): CreditRun | null {
      const row = sql('SELECT * FROM credit_runs WHERE chat_id = ? AND ended_at IS NULL').get(chatId);
      return row ? table.read(row) : null;
    },
    /** All that run, the newest first. */
    running: (): CreditRun[] => sql('SELECT * FROM credit_runs WHERE ended_at IS NULL ORDER BY at DESC, id DESC').all().map(table.read),
    /** What this key has paid since then, for runs that have ended. */
    spent: (adapter: string, keyMark: string, since: number): number =>
      sql('SELECT total(spent) AS sum FROM credit_runs WHERE adapter = ? AND key_mark = ? AND at >= ? AND ended_at IS NOT NULL').get(adapter, keyMark, since)!.sum as number,

    /** From now on this chat goes by key, until its plan is there again; null: nobody knows when, so only for one turn. */
    on: (chatId: string, until: number | null): void => void sql('INSERT OR REPLACE INTO credit_chats (chat_id, until) VALUES (?, ?)').run(chatId, until),
    off: (chatId: string): boolean => sql('DELETE FROM credit_chats WHERE chat_id = ?').run(chatId).changes === 1n,
    onOf(chatId: string): { until: number | null } | null {
      const row = sql('SELECT until FROM credit_chats WHERE chat_id = ?').get(chatId);
      return row ? { until: row.until as number | null } : null;
    },
    allOn: (adapter: string): string[] => sql('SELECT chat_id FROM credit_chats JOIN chats ON id = chat_id WHERE adapter = ?').all(adapter).map((row) => row.chat_id as string),
    /** The questions whether to go on so that are open, in this chat or in all of this agent. */
    asked: (adapter: string, chatId: string | null = null): { chatId: string; askId: string }[] =>
      sql(`SELECT chat_id AS chatId, ask_id AS askId FROM asks JOIN chats ON id = chat_id WHERE asks.state = 'open' AND ask_id LIKE 'app:credits:%' AND adapter = ?1 AND (?2 IS NULL OR chat_id = ?2)`)
        .all(adapter, chatId).map((row) => ({ ...row }) as { chatId: string; askId: string }),
    inOne,
  };
}
