import path from 'node:path';

import type { Writer } from '../../protocol/git.ts';
import { askedBeside } from './chats.ts';
import type { Base } from './open.ts';

/** A file that an act of an agent changed. `helper`: what the helper of that chat was called for that did it. */
export interface Deed {
  chatId: string;
  helper?: string;
  /** As the agent wrote it: whole, or from the folder. */
  path: string;
  /** When, for each time an act said so. */
  times?: number[];
}

/**
 * The files that chats of one folder were seen to change, of all that did something since a time. Rows a chat got from another began before it did.
 * By the index that holds nothing else, so that only acts that change files are read, and not all rows.
 * shortcut: of all chats; once there are 100,000 of them, a table of its own is to be kept by the fold.
 */
export const deedsOf = ({ sql }: Base) => (folder: string, since: number): Deed[] =>
  sql(`
    SELECT items.chat_id AS chatId, json_extract(above.body, '$.act.title') AS helper, name.value AS path, json_group_array(items.at) AS times
    FROM chats
    JOIN items INDEXED BY changes_by_time ON items.chat_id = chats.id AND items.epoch = chats.epoch AND items.kind = 'act' AND items.body ->> '$.act.kind' = 'change' AND json_extract(items.body, '$.state') = 'ok'
    LEFT JOIN items AS above ON above.chat_id = items.chat_id AND above.epoch = items.epoch AND above.item_id = items.parent
    JOIN json_each(items.body, '$.act.files') AS file
    JOIN json_each(json_array(json_extract(file.value, '$.path'), json_extract(file.value, '$.from'))) AS name ON name.value IS NOT NULL
    WHERE chats.folder = ?1 AND chats.changed_at >= ?2 AND items.at >= chats.created_at
    GROUP BY items.chat_id, helper, name.value
    UNION
    SELECT made_files.chat_id, NULL, path, '[]' FROM chats JOIN made_files ON made_files.chat_id = chats.id
    JOIN items AS turn ON turn.chat_id = chats.id AND turn.epoch = chats.epoch AND turn.item_id = made_files.turn_id
    WHERE chats.folder = ?1 AND chats.changed_at >= ?2
  `)
    .all(folder, since)
    .map(({ chatId, helper, path, times }) => ({ chatId: chatId as string, path: path as string, times: JSON.parse(times as string) as number[], ...(helper !== null && { helper: helper as string }) }));

/**
 * The files that agents in any folder began to change since this moment, whole paths: also in what was taken back in a chat, for it was done all
 * the same. Rows a chat got from another began before it did. Not what only the states of a folder show: a landing takes no file along on that.
 * `chatId`: only those of this chat, without reading what the others did.
 */
export const deedsSinceOf = ({ sql }: Base) => (since: number, chatId?: string): Deed[] => {
  const rows = sql(`
    SELECT chat_id AS chatId, folder, file.value ->> '$.path' AS path, file.value ->> '$.from' AS source
    FROM items JOIN chats ON chats.id = chat_id, json_each(items.body, '$.act.files') AS file
    WHERE kind = 'act' AND body ->> '$.act.kind' = 'change' AND ${chatId === undefined ? '' : 'chat_id = ?2 AND +'}items.at >= ?1 AND items.at >= chats.created_at AND body ->> '$.state' <> 'refused'
  `).all(since, ...(chatId === undefined ? [] : [chatId])) as { chatId: string; folder: string; path: string; source: string | null }[];
  return rows.flatMap(({ chatId, folder, path: file, source }) => [file, ...(source ? [source] : [])].map((one) => ({ chatId, path: path.resolve(folder, one) })));
};

/** Notes what a turn changed though no act says so. Whether nobody else can have done it is for the caller to know. */
export const madeOf = ({ sql, inOne }: Base) => (chatId: string, turnId: string, paths: string[], at: number): void =>
  inOne(() => paths.forEach((one) => sql('INSERT OR IGNORE INTO made_files VALUES (?, ?, ?, ?)').run(chatId, turnId, one, at)));

/** The folders in which other chats had a turn since then, or still have something running. A question beside a chat that may only read changes nothing there. */
export const othersAtWorkOf = ({ sql }: Base) => (chatId: string, since: number): string[] =>
  sql(`
    SELECT DISTINCT folder FROM chats WHERE id <> ?1 AND (background <> '[]' OR id IN (
      SELECT chat_id FROM items WHERE kind = 'turn' AND (json_extract(body, '$.endedAt') > ?2 OR json_extract(body, '$.endedAt') IS NULL)
    )) AND NOT (options ->> '$.permission' = 'read' AND EXISTS (SELECT 1 FROM settings WHERE scope = chats.id AND name = '${askedBeside}'))
  `).all(chatId, since).map((row) => row.folder as string);

/** An edit an agent made, as far as its diff was kept. */
export interface Edit extends Writer {
  /** The folder its chat works in, from which `path` is said when it is not a whole one. */
  folder: string;
  path: string;
  diff: string;
}

/** Every edit of a file of this name that any chat was seen to make, the newest first, also in what was taken back there. The model is the one of that turn, never the one the chat has now. */
export const editsOf = ({ sql }: Base) => (name: string): Edit[] =>
  sql(`
    SELECT items.chat_id AS chatId, chats.title, chats.adapter, chats.folder, items.at, file.value ->> '$.path' AS path, file.value ->> '$.diff' AS diff,
      above.body ->> '$.act.title' AS helper, CASE WHEN above.body IS NULL THEN turn.body ->> '$.model' ELSE above.body ->> '$.act.model' END AS model
    FROM items JOIN chats ON chats.id = items.chat_id
    JOIN json_each(items.body, '$.act.files') AS file
    LEFT JOIN items AS turn ON turn.chat_id = items.chat_id AND turn.epoch = items.epoch AND turn.item_id = items.turn_id AND turn.kind = 'turn'
    LEFT JOIN items AS above ON above.chat_id = items.chat_id AND above.epoch = items.epoch AND above.item_id = items.parent
    WHERE items.kind = 'act' AND items.body ->> '$.act.kind' = 'change' AND items.body ->> '$.state' = 'ok' AND items.at >= chats.created_at
      AND file.value ->> '$.diff' IS NOT NULL AND (file.value ->> '$.path' = ?1 OR substr(file.value ->> '$.path', -length(?1) - 1) IN ('/' || ?1, '\\' || ?1))
    ORDER BY items.at DESC, items.rowid DESC LIMIT 2000
  `).all(name) as unknown as Edit[];
