import { unspaced } from '../../protocol/plain.ts';
import { askedBeside } from './chats.ts';
import type { Base } from './open.ts';

const everyUnspaced = new RegExp(unspaced, 'gu');
const signBeside = new RegExp(`(?<=${unspaced})[^\\p{L}\\p{N}]|[^\\p{L}\\p{N}](?=${unspaced})`, 'gu');

/**
 * A text as `texts` holds it and is asked for it: as `plainOf` has it, only with whole Korean syllables, and each letter of Chinese and Japanese a word
 * of its own. Where a sign stood beside one there is a word nobody can write, or a phrase would be found over a comma.
 */
export const searched = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}+/gu, '').toLowerCase().replaceAll('đ', 'd').normalize('NFC').replaceAll(signBeside, ' \ue000 ').replaceAll(everyUnspaced, ' $& ');

/** All of these words, each as the beginning of one. In quotes nothing is taken for a sign of the search language. */
export const queryOf = (words: string[]): string => words.map((word) => `"${searched(word).replaceAll('"', '""')}"*`).join(' ');

/** After so many rows that fit, the last that came, the search ends: it runs while everything else waits. */
const mostLooked = 20_000;

const ofWords = `items.id, items.chat_id AS chatId, items.item_id AS itemId, items.at, items.body ->> '$.who' AS who, items.body ->> '$.text' AS text`;

export interface FoundRow {
  id: number;
  chatId: string;
  itemId: string;
  at: number;
  who: 'agent' | 'person';
  text: string;
}

/** One place where the words stand. */
export interface Hit {
  id: number;
  chatId: string;
  at: number;
  /** In so many places of its chat; said with the first of them only. */
  places: number;
}

/** Reads for the search. The words themselves come into `texts` when a turn ends (`settleWords`); nothing here writes. */
export function findingOf({ sql, inOne }: Base) {
  return {
    /**
     * Rows whose words fit, the last said first: the number of a row says only when it came here, and an old chat may have come today. SQLite's own measure
     * of how well a row fits is not asked for: it reads every row with one of the words, a second long for common ones. What helpers said is left out, and
     * what the app told an agent; the index has none of both. At most `perChat` of each chat.
     */
    newest(words: string[], projectId: string | null, perChat: number): Hit[] {
      return sql(`
        SELECT id, chatId, at, iif(place = 1, places, 0) AS places FROM (
          SELECT items.id, items.chat_id AS chatId, items.at, row_number() OVER (PARTITION BY items.chat_id ORDER BY items.at DESC, items.id DESC) AS place, count(*) OVER (PARTITION BY items.chat_id) AS places
          FROM (SELECT rowid AS id FROM texts WHERE texts MATCH ?1 ORDER BY rowid DESC LIMIT ${mostLooked}) AS hits
          CROSS JOIN items INDEXED BY words_by_id ON items.id = hits.id
          WHERE items.kind = 'words' AND items.parent IS NULL AND instr(items.body, '"from":"app"') = 0 AND (?2 IS NULL OR items.chat_id IN (SELECT id FROM chats WHERE project_id = ?2))
        ) WHERE place <= ?3 ORDER BY at DESC
      `).all(queryOf(words), projectId, perChat) as unknown as Hit[];
    },
    rows(ids: number[]): FoundRow[] {
      return sql(`SELECT ${ofWords} FROM items WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as unknown as FoundRow[];
    },
    /** Puts some of the rows, the newest first, that `texts_again` names into the search anew. False when none is left. */
    putAgain(most: number): boolean {
      return inOne(() => {
        const some = 'SELECT id FROM texts_again ORDER BY id DESC LIMIT ?';
        // What was taken back or thrown away meanwhile is not there for the search; what is still being said comes at the end of its turn.
        sql(`
          INSERT OR REPLACE INTO texts (rowid, text) SELECT items.id, searched(body ->> '$.text') FROM items JOIN chats ON chats.id = chat_id AND chats.epoch = items.epoch
          WHERE items.id IN (${some}) AND kind = 'words' AND open = 0
        `).run(most);
        return sql(`DELETE FROM texts_again WHERE id IN (${some})`).run(most).changes === BigInt(most);
      });
    },
    /** Words of turns that run: they are not in `texts` yet. */
    unsettled(): FoundRow[] {
      return sql(`
        SELECT ${ofWords} FROM chats CROSS JOIN items ON items.chat_id = chats.id AND items.epoch = chats.epoch
        WHERE chats.turn_id IS NOT NULL AND items.open = 1 AND items.kind = 'words' AND items.parent IS NULL AND items.body ->> '$.from' IS NOT 'app' ORDER BY items.at DESC
      `).all() as unknown as FoundRow[];
    },
    /** Without those that only answer a question beside another one: they hold all that was said there once more. */
    chats: () =>
      sql('SELECT id, project_id AS projectId, adapter, title, archived_at AS archivedAt, changed_at AS changedAt FROM chats WHERE NOT EXISTS (SELECT 1 FROM settings WHERE scope = chats.id AND name = ?) ORDER BY changed_at DESC').all(askedBeside) as
        { id: string; projectId: string; adapter: string; title: string; archivedAt: number | null; changedAt: number }[],
    goals: () =>
      sql('SELECT id, project_id AS projectId, lead_chat_id AS chatId, title, wish, changed_at AS changedAt FROM goals ORDER BY changed_at DESC').all() as
        { id: string; projectId: string; chatId: string; title: string; wish: string; changedAt: number }[],
  };
}
