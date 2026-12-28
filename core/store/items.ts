import type { Cursor, Item, ItemOf } from '../../protocol/items.ts';
import type { Page } from '../../protocol/wire.ts';
import { queryOf } from './finding.ts';
import type { Base } from './open.ts';

/** More than this and a reader starts again from the last page. */
const mostRows = 200;
const mostBytes = 512 * 1024;
const pageRows = 60;

export const changedAfter = 'SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND last_seq > ? ORDER BY last_seq LIMIT ?';
export const placedBefore = 'SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND first_seq < ? ORDER BY first_seq DESC LIMIT ?';
/** The plus keeps SQLite from going by place, through every row of the chat: only the few that are open are looked at. */
export const openAsksBefore = `SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'ask' AND open = 1 AND +first_seq < ? ORDER BY +first_seq`;

export function toItem(row: Record<string, unknown>): Item {
  return {
    itemId: row.item_id,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
    at: row.at,
    turnId: row.turn_id,
    parent: row.parent,
    kind: row.kind,
    body: JSON.parse(row.body as string),
  } as Item;
}

export function cursorOf({ sql }: Base, chatId: string): Cursor {
  const row = sql('SELECT epoch, seq FROM chats WHERE id = ?').get(chatId);
  if (!row) throw new Error(`There is no chat ${chatId}`);
  return { epoch: row.epoch as number, seq: row.seq as number };
}

export function itemsOf(base: Base) {
  const { sql } = base;

  /** The `limit` rows that stand before the seq `before`, oldest first. Null: the last ones, and behind them the questions still open that are older. */
  function olderRows(chatId: string, before: number | null, limit: number): Page {
    const { epoch } = cursorOf(base, chatId);
    const found = sql(placedBefore).all(chatId, epoch, before ?? Number.MAX_SAFE_INTEGER, limit + 1);
    const more = found.length > limit;
    const page = found.slice(0, limit).reverse();
    const asks = before === null && more ? sql(openAsksBefore).all(chatId, epoch, page[0]!.first_seq!) : [];
    return { items: [...page, ...asks].map(toItem), epoch, more };
  }

  return {
    olderRows,
    /** The `limit` rows that begin after this seq, oldest first: for reading a chat from its beginning on. */
    rowsAfter(chatId: string, after: number, limit: number): Item[] {
      const { epoch } = cursorOf(base, chatId);
      return sql('SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND first_seq > ? ORDER BY first_seq LIMIT ?').all(chatId, epoch, after, limit).map(toItem);
    },
    /** Every row that changed after the cursor, as it is now; too many, or a cursor of another epoch: the last page with all open questions, as a reset. */
    rowsSince(chatId: string, cursor: Cursor | null): { reset: boolean; items: Item[]; cursor: Cursor } {
      const now = cursorOf(base, chatId);
      if (cursor && cursor.epoch === now.epoch && cursor.seq <= now.seq) {
        const found = sql(changedAfter).all(chatId, now.epoch, cursor.seq, mostRows + 1);
        const bytes = found.reduce((sum, row) => sum + Buffer.byteLength(row.body as string), 0);
        if (found.length <= mostRows && bytes <= mostBytes) {
          return { reset: false, items: found.map(toItem).sort((a, b) => a.firstSeq - b.firstSeq), cursor: now };
        }
      }
      return { reset: true, items: olderRows(chatId, null, pageRows).items, cursor: now };
    },
    /** The commands the agent of a chat itself ran since then and that ended, the last first. */
    commandsSince(chatId: string, since: number): { command: string; ok: boolean; at: number }[] {
      const { epoch } = cursorOf(base, chatId);
      const found: { command: string; ok: boolean; at: number }[] = [];
      // From the end, and no further back than asked for: a chat may have 50,000 rows.
      for (const row of sql(`SELECT at, kind, iif(kind = 'act', body, NULL) AS body FROM items WHERE chat_id = ? AND epoch = ? ORDER BY first_seq DESC`).iterate(chatId, epoch)) {
        if ((row.at as number) < since) break;
        if (row.kind !== 'act') continue;
        const { act, state } = JSON.parse(row.body as string) as ItemOf<'act'>['body'];
        if (act.kind === 'run' && (state === 'ok' || state === 'failed')) found.push({ command: act.command, ok: state === 'ok', at: row.at as number });
      }
      return found;
    },
    /** These rows as they are now; one that is not there is left out. */
    rowsOf(chatId: string, itemIds: string[]): Item[] {
      const { epoch } = cursorOf(base, chatId);
      return itemIds.flatMap((itemId) => {
        const row = sql('SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND item_id = ?').get(chatId, epoch, itemId);
        return row ? [toItem(row)] : [];
      });
    },
    /** All rows of one turn but its own. */
    rowsIn(chatId: string, turnId: string): Item[] {
      return sql("SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND turn_id = ? AND kind != 'turn' ORDER BY first_seq").all(chatId, cursorOf(base, chatId).epoch, turnId).map(toItem);
    },
    /** The message of a person that began the last turn of a chat, null when nobody wrote it. */
    openerOf(chatId: string): string | null {
      const row = sql(`
        SELECT item_id FROM items WHERE chat_id = ?1 AND epoch = (SELECT epoch FROM chats WHERE id = ?1) AND kind = 'words' AND body ->> '$.who' = 'person'
          AND turn_id = (SELECT item_id FROM items WHERE chat_id = ?1 AND epoch = (SELECT epoch FROM chats WHERE id = ?1) AND kind = 'turn' ORDER BY first_seq DESC LIMIT 1)
        ORDER BY first_seq LIMIT 1
      `).get(chatId);
      return (row?.item_id as string | undefined) ?? null;
    },
    /** What the chat began with; null: nobody has written yet. */
    firstWords(chatId: string): string | null {
      const row = sql(`
        SELECT body ->> '$.text' AS text FROM items WHERE chat_id = ?1 AND epoch = (SELECT epoch FROM chats WHERE id = ?1) AND kind = 'words' AND body ->> '$.who' = 'person' ORDER BY first_seq LIMIT 1
      `).get(chatId);
      return (row?.text as string | undefined) ?? null;
    },

    /** Whether a person has written in this chat after this moment, by their own hand. */
    personSince(chatId: string, at: number): boolean {
      return sql(`
        SELECT 1 FROM items WHERE chat_id = ? AND epoch = (SELECT epoch FROM chats WHERE id = chat_id) AND at > ? AND kind = 'words' AND body ->> '$.who' = 'person' AND body ->> '$.from' IS NULL LIMIT 1
      `).get(chatId, at) !== undefined;
    },
    /** What the agent itself has written since a person last did, in its order. */
    agentWords(chatId: string): string[] {
      const { epoch } = cursorOf(base, chatId);
      return sql(`
        SELECT body ->> '$.text' AS text FROM items WHERE chat_id = ?1 AND epoch = ?2 AND kind = 'words' AND parent IS NULL AND body ->> '$.who' = 'agent'
          AND first_seq > ifnull((SELECT max(first_seq) FROM items WHERE chat_id = ?1 AND epoch = ?2 AND kind = 'words' AND body ->> '$.who' = 'person' AND body ->> '$.from' IS NULL), 0)
        ORDER BY first_seq
      `).all(chatId, epoch).map((row) => row.text as string);
    },
    /** The files agents were seen to change since then, as they wrote them, and the folder their chat works in. */
    changesSince(at: number): { chatId: string; folder: string; path: string }[] {
      return sql(`
        SELECT items.chat_id AS chatId, chats.folder, file.value ->> '$.path' AS path
        FROM chats JOIN items ON items.chat_id = chats.id AND items.epoch = chats.epoch, json_each(items.body, '$.act.files') AS file
        WHERE chats.changed_at >= ?1 AND items.kind = 'act' AND items.at >= ?1
      `).all(at) as never;
    },
    /** Rows of words in which every word of `text` begins a word, newest first; accents do not count. */
    findWords(text: string, limit: number): { chatId: string; itemId: string }[] {
      const words = text.split(/[\s\0]+/).filter(Boolean);
      if (words.length === 0) return [];
      return sql(`
        SELECT chat_id AS chatId, item_id AS itemId FROM texts JOIN items ON items.id = texts.rowid
        WHERE texts MATCH ? ORDER BY texts.rowid DESC LIMIT ?
      `).all(queryOf(words), limit).map((row) => ({ chatId: row.chatId as string, itemId: row.itemId as string }));
    },
  };
}

/** Puts the words of this chat that wait for it into the search. */
export function settleWords({ sql }: Base, chatId: string, epoch: number): void {
  const waiting = `chat_id = ? AND epoch = ? AND kind = 'words' AND open = 1`;
  sql(`INSERT OR REPLACE INTO texts (rowid, text) SELECT id, searched(body ->> '$.text') FROM items WHERE ${waiting}`).run(chatId, epoch);
  sql(`UPDATE items SET open = 0 WHERE ${waiting}`).run(chatId, epoch);
}
