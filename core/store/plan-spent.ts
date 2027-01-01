import { ownAccount } from '../../protocol/accounts.ts';
import type { Used } from '../goals/budget.ts';
import type { Base } from './open.ts';
import { waits } from './outside-words.ts';

/** What one chat used with one model. */
export interface UsedByChat extends Used {
  chatId: string;
  model: string;
}
/** One turn that is over, and what it was for. */
export interface SpentTurn extends UsedByChat {
  projectId: string;
  isHelper: boolean;
  effort: string | null;
  byKey: boolean;
  from: number;
  to: number;
}
/** What a chat used on one day. */
export interface SpentDay extends UsedByChat {
  projectId: string;
  isHelper: boolean;
  on: string;
  turns: number;
  time: number;
}

/** As `payerOf` says it. A turn of an agent that has left the chat since says itself which account it was. */
const payer = `coalesce(body ->> '$.adapter', chats.adapter) || coalesce('@' || nullif(iif(body ->> '$.adapter' IS NULL, chats.options ->> '$.account', body ->> '$.account'), '${ownAccount}'), '')`;
/** Of one that was taken back the last row counts, for it was paid too. */
const ended = `
  SELECT items.chat_id, max(items.epoch), items.at, project_id, parent_chat_id, json_extract(body, '$.endedAt') AS ended, coalesce(body ->> '$.model', chats.model, chats.options ->> '$.model', '') AS model,
    coalesce(body ->> '$.effort', chats.options ->> '$.effort') AS effort, body ->> '$.byKey' IS NOT NULL AS by_key,
    coalesce(body ->> '$.used.input', 0) AS input, coalesce(body ->> '$.used.cacheRead', 0) AS cache_read, coalesce(body ->> '$.used.cacheWritten', 0) AS cache_written, coalesce(body ->> '$.used.output', 0) AS output, body ->> '$.used.price' AS price
  FROM items JOIN chats ON chats.id = items.chat_id
  WHERE kind = 'turn' AND json_extract(body, '$.endedAt') >= :from AND json_extract(body, '$.endedAt') < :to AND items.at >= chats.created_at
    AND ${payer} = :adapter
  GROUP BY items.chat_id, item_id`;

/** `adapter`: an agent, or a payer where the person has several accounts with it (`payerOf`). What one used in a time that begins and ends at any minute: `used_days` knows whole days only. */
export function planSpentOf({ sql }: Base) {
  return {
    /** What was taken from its plan by turns that ended from then until then, without what a key paid for. `day`: how many times 24 hours after the beginning. */
    turns(adapter: string, from: number, to: number): (UsedByChat & { day: number })[] {
      return sql(`
        SELECT chat_id AS chatId, model, CAST((ended - :from) / 86400000 AS INTEGER) AS day, total(input) AS input, total(cache_read) AS cacheRead, total(cache_written) AS cacheWritten, total(output) AS output,
          iif(total(iif(price IS NULL, input + cache_read + cache_written + output, 0)) = 0, sum(price), NULL) AS price
        FROM (${ended}) WHERE by_key = 0 GROUP BY 1, 2, 3
      `).all({ adapter, from, to }).map((row) => ({ ...row })) as unknown as (UsedByChat & { day: number })[];
    },
    /** The same turns one by one, also those a key paid for. */
    each(adapter: string, from: number, to: number): SpentTurn[] {
      return sql(`
        SELECT chat_id AS chatId, project_id AS projectId, parent_chat_id IS NOT NULL AS isHelper, model, effort, by_key AS byKey, at AS "from", ended AS "to", input, cache_read AS cacheRead, cache_written AS cacheWritten, output, price FROM (${ended})
      `).all({ adapter, from, to }).map((row) => ({ ...row, isHelper: row.isHelper === 1, byKey: row.byKey === 1 })) as unknown as SpentTurn[];
    },
    /** That of chats whose rows are not here yet, of which only the day is known: both within. */
    outside(adapter: string, from: string, to: string): SpentDay[] {
      return sql(`
        SELECT chats.id AS chatId, project_id AS projectId, parent_chat_id IS NOT NULL AS isHelper, day AS "on", coalesce(nullif(outside_used.model, ''), chats.model, chats.options ->> '$.model', '') AS model,
          turns, time, input, cache_read AS cacheRead, cache_written AS cacheWritten, output
        FROM chats JOIN own_sessions ON own_sessions.chat_id = chats.id JOIN outside_used ON outside_used.adapter = own_sessions.adapter AND outside_used.agent_session = own_sessions.agent_session
        WHERE ${waits} AND outside_used.adapter = :adapter AND day BETWEEN :from AND :to
      `).all({ adapter, from, to }).map((row) => ({ ...row, isHelper: row.isHelper === 1 })) as unknown as SpentDay[];
    },
  };
}
