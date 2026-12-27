import { queryOf, searched } from './finding.ts';
import type { Base } from './open.ts';

/**
 * What was said in chats whose rows are not here: those begun in the agents' own programs, and those of ours that came with their session alone and were
 * never opened: the words, for the search, and what was used. Once such a chat gets its rows both go: then they are told by those.
 */

/** So many letters at most for all of them together, and for one chat: of a longer one the oldest words are left out. */
export const mostLetters = { all: 500_000_000, chat: 2_000_000, words: 32_000 };

export interface SaidRow {
  itemId: string;
  at: number;
  who: 'agent' | 'person';
  text: string;
}
/** What the turns of a session that ended on this day used, by the model of each. */
export interface UsedThen {
  day: string;
  /** Null: the agent did not say. */
  model: string | null;
  turns: number;
  time: number;
  input: number;
  cacheRead: number;
  cacheWritten: number;
  output: number;
}
/** A session whose words can be read. `chatId`: of the chat of ours that waits for its rows. */
export interface Session {
  adapter: string;
  agentSession: string;
  chatId: string | null;
  folder: string;
  file: string;
  size: number;
  createdAt: number;
  changedAt: number;
  /** When the chat of ours began: what is older in its file is another's, of which it is a branch. */
  since: number;
}
export interface OutsideHit {
  id: number;
  adapter: string;
  agentSession: string;
  at: number;
  /** In so many places of this chat; said with the first of them only. */
  places: number;
}

/** After so many rows that fit the search ends. They came the newest chat first. */
const mostLooked = 10_000;
/** A chat of ours without its rows. */
export const waits = 'epoch = 0 AND run_id IS NULL AND start IS NULL';

/** To be called within the transaction in which its rows come, or it goes. */
export function dropWords({ sql }: Base, adapter: string, agentSession: string): void {
  sql('DELETE FROM outside_texts WHERE rowid IN (SELECT id FROM outside_words WHERE adapter = ? AND agent_session = ?)').run(adapter, agentSession);
  sql('DELETE FROM outside_words WHERE adapter = ? AND agent_session = ?').run(adapter, agentSession);
  for (const table of ['outside_read', 'outside_used']) sql(`DELETE FROM ${table} WHERE adapter = ? AND agent_session = ?`).run(adapter, agentSession);
}

export function outsideWordsOf(base: Base) {
  const { sql, inOne } = base;
  return {
    /** Sessions of chats of ours that wait for their rows, also the earlier ones of a chat that has several. Where its file is, only a look at the disk has told. */
    waiting(): Session[] {
      return sql(`
        SELECT own.adapter, own.agent_session AS agentSession, chats.id AS chatId, coalesce(found.folder, chats.folder) AS folder, coalesce(found.file, '') AS file,
          coalesce(found.size, 0) AS size, coalesce(found.created_at, chats.created_at) AS createdAt, coalesce(found.changed_at, chats.changed_at) AS changedAt, chats.created_at AS since
        FROM chats JOIN own_sessions AS own ON own.chat_id = chats.id LEFT JOIN outside_chats AS found ON found.adapter = own.adapter AND found.agent_session = own.agent_session
        WHERE ${waits}
      `).all() as unknown as Session[];
    },
    /** What was read of each, by adapter and session, and how large its file was then. */
    read: () => new Map(sql(`SELECT adapter || '/' || agent_session AS key, size, state, at FROM outside_read`).all().map((row) => [row.key as string, row as unknown as { size: number; state: 'read' | 'failed'; at: number }])),
    letters: (): number => sql('SELECT coalesce(sum(letters), 0) AS letters FROM outside_read').get()!.letters as number,
    /** Before the first of its words come: what was there of it goes, and it does not count as read until `done`. */
    begin: (adapter: string, agentSession: string): void => inOne(() => dropWords(base, adapter, agentSession)),
    add(adapter: string, agentSession: string, rows: SaidRow[]): void {
      inOne(() => {
        for (const { itemId, at, who, text } of rows) {
          const { id } = sql('INSERT INTO outside_words (adapter, agent_session, item_id, at, who, text) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET text = excluded.text RETURNING id').get(adapter, agentSession, itemId, at, who, text)!;
          sql('INSERT OR REPLACE INTO outside_texts (rowid, text) VALUES (?, ?)').run(id!, searched(text));
        }
      });
    },
    addUsed(adapter: string, agentSession: string, days: UsedThen[]): void {
      const add = sql('INSERT INTO outside_used VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      inOne(() => { for (const one of days) add.run(adapter, agentSession, one.day, one.model ?? '', one.turns, one.time, one.input, one.cacheRead, one.cacheWritten, one.output); });
    },
    done(adapter: string, agentSession: string, size: number, state: 'read' | 'failed', at: number): void {
      sql(`
        INSERT OR REPLACE INTO outside_read (adapter, agent_session, size, state, at, letters)
        VALUES (?1, ?2, ?3, ?4, ?5, (SELECT coalesce(sum(length(text)), 0) FROM outside_words WHERE adapter = ?1 AND agent_session = ?2))
      `).run(adapter, agentSession, size, state, at);
    },
    /** Those whose words fit, the last said first, at most `perChat` of each chat. */
    find(words: string[], perChat: number): OutsideHit[] {
      return sql(`
        SELECT id, adapter, agentSession, at, iif(place = 1, places, 0) AS places FROM (
          SELECT said.id, adapter, agent_session AS agentSession, at, row_number() OVER (PARTITION BY adapter, agent_session ORDER BY at DESC, said.id DESC) AS place, count(*) OVER (PARTITION BY adapter, agent_session) AS places
          FROM (SELECT rowid AS id FROM outside_texts WHERE outside_texts MATCH ? LIMIT ${mostLooked}) AS hits CROSS JOIN outside_words AS said INDEXED BY outside_words_by_id ON said.id = hits.id
        ) WHERE place <= ? ORDER BY at DESC
      `).all(queryOf(words), perChat) as unknown as OutsideHit[];
    },
    rows(ids: number[]): (SaidRow & Omit<OutsideHit, 'places'>)[] {
      return sql('SELECT id, adapter, agent_session AS agentSession, item_id AS itemId, at, who, text FROM outside_words WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as never;
    },
  };
}
