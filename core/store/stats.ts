import type { FileChange } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { wordsOf } from '../../protocol/reply.ts';
import type { Asked, FlowAct } from '../../protocol/stats.ts';
import type { Pause } from '../../protocol/worked.ts';
import type { Turn, Used } from '../goals/budget.ts';
import { waitedTo } from './fold.ts';
import { cursorOf } from './items.ts';
import type { Base } from './open.ts';
import { waits } from './outside-words.ts';

/** A turn that is over, as it is added up. */
export interface EndedTurn {
  seq: number;
  from: number;
  to: number;
  model: string;
  /** Null: the agent the chat has now. */
  adapter: string | null;
  byKey: boolean;
  used: Used;
}
/** How far a chat is added up, and how its last turn left it. */
export interface Counted {
  seq: number;
  model: string;
  context: number | null;
  warmUntil: number | null;
}
export interface DayPart extends Used {
  day: string;
  chatId: string;
  goalId: string;
  model: string;
  adapter?: string | null;
  byKey: boolean;
  time: number;
  warm: number;
  cold: number;
  lost: number;
}
/** Added up over everything that has the same key, agent and model, and was paid for in the same way. */
export interface Added extends Used {
  key: string;
  adapter: string;
  model: string;
  byKey: boolean;
  turns: number;
  time: number;
  warm: number;
  cold: number;
  lost: number;
}
export interface LandedRound {
  goalId: string;
  round: number;
  day: string;
  at: number;
  commits: number;
  files: number;
  added: number;
  removed: number;
}
export interface Span {
  /** Days, both within. */
  from: string;
  to: string;
  projectId: string | null;
  adapter?: string | undefined;
}

const sums = ['turns', 'time', 'input', 'cache_read AS cacheRead', 'cache_written AS cacheWritten', 'output', 'warm', 'cold', 'lost']
  .map((one) => one.split(' AS ')).map(([column, name = column]) => `sum(${column}) AS ${name}`)
  // Null unless it was told for all of these tokens.
  .concat('iif(total(priced) >= total(input + cache_read + cache_written + output), sum(price), NULL) AS price').join(', ');
/** The days of all chats: added up as turns ended, or, of one whose rows are not here yet, as they were read out of its agent's file. */
const days = `(
  SELECT day, chat_id, goal_id, model, by_key, turns, time, input, cache_read, cache_written, output, warm, cold, lost, adapter, tokens AS priced, price FROM used_days LEFT JOIN used_prices USING (day, chat_id, goal_id, model, by_key)
  UNION ALL SELECT day, chats.id, '', coalesce(nullif(outside_used.model, ''), chats.model, chats.options ->> '$.model', ''), 0, turns, time, input, cache_read, cache_written, output, 0, 0, 0, outside_used.adapter, 0, NULL
  FROM chats JOIN own_sessions ON own_sessions.chat_id = chats.id JOIN outside_used ON outside_used.adapter = own_sessions.adapter AND outside_used.agent_session = own_sessions.agent_session WHERE ${waits}
) AS used`;
const within = 'day BETWEEN :from AND :to AND (:projectId IS NULL OR chats.project_id = :projectId) AND (:adapter IS NULL OR coalesce(used.adapter, chats.adapter) = :adapter)';

/** Days of use, added up as turns end: nobody who asks what was used has to read the chats. */
export function statsOf(base: Base) {
  const { sql } = base;

  function added(key: string, { from, to, projectId, adapter }: Span, only = 'TRUE', more: Record<string, string> = {}): Added[] {
    return sql(`
      SELECT ${key} AS key, coalesce(used.adapter, chats.adapter) AS its, used.model, by_key AS byKey, ${sums} FROM ${days} JOIN chats ON chats.id = chat_id
      WHERE ${within} AND ${only} GROUP BY key, its, used.model, by_key
    `).all({ from, to, projectId, adapter: adapter ?? null, ...more }).map(({ its, ...row }) => ({ ...row, adapter: its, byKey: row.byKey === 1 })) as unknown as Added[];
  }

  return {
    /** Chats with turns, of which none is added up yet. */
    uncounted: (): string[] => sql(`SELECT DISTINCT chat_id FROM items WHERE kind = 'turn' AND chat_id NOT IN (SELECT chat_id FROM counted)`).all().map((row) => row.chat_id as string),
    counted(chatId: string): Counted | null {
      const row = sql('SELECT seq, model, context, warm_until AS warmUntil FROM counted WHERE chat_id = ?').get(chatId);
      return row ? ({ ...row } as unknown as Counted) : null;
    },
    /** Those after this seq, also of an older epoch if `since` is 0: what was taken back was paid for. Rows of another chat began before this one did. */
    endedTurns(chatId: string, since: number): EndedTurn[] {
      return sql(`
        SELECT first_seq, items.at, body, max(items.epoch), coalesce(body ->> '$.model', chats.model, chats.options ->> '$.model', '') AS model
        FROM items JOIN chats ON chats.id = items.chat_id
        WHERE items.chat_id = ?1 AND (items.epoch = chats.epoch OR ?2 = 0) AND first_seq > ?2 AND kind = 'turn' AND body ->> '$.endedAt' IS NOT NULL AND items.at >= chats.created_at
        GROUP BY item_id ORDER BY first_seq
      `).all(chatId, since).map((row) => {
        const { endedAt, used, byKey = false, adapter = null } = JSON.parse(row.body as string) as ItemOf<'turn'>['body'];
        return { seq: row.first_seq as number, from: row.at as number, to: endedAt!, model: row.model as string, adapter, byKey, used };
      });
    },
    /**
     * The last turns a person asked for that came to their end, with the effort of each; one from before efforts were noted has that of its chat now. `models` empty: those of
     * chats without a choice of their own.
     */
    byEffort(adapter: string, models: string[], since: number): { effort: string | null; model: string; used: Used }[] {
      return sql(`
        SELECT coalesce(body ->> '$.effort', chats.options ->> '$.effort') AS effort, coalesce(body ->> '$.model', chats.model, chats.options ->> '$.model', '') AS model, body -> '$.used' AS used
        FROM items JOIN chats ON chats.id = items.chat_id
        WHERE kind = 'turn' AND json_extract(body, '$.endedAt') > ?1 AND body ->> '$.how' = 'done' AND body ->> '$.woken' = 0 AND body ->> '$.folds' IS NULL AND body ->> '$.byKey' IS NULL
          AND parent_chat_id IS NULL AND items.epoch = chats.epoch AND items.at >= chats.created_at AND coalesce(body ->> '$.adapter', chats.adapter) = ?2
          AND iif(json_array_length(?3) = 0, chats.options ->> '$.model' IS NULL, coalesce(body ->> '$.model', chats.model) IN (SELECT value FROM json_each(?3))
            -- The agent may call it by a name we do not know: then it is the one the chat has now.
            OR (coalesce(body ->> '$.model', chats.model) IS chats.model AND chats.options ->> '$.model' IN (SELECT value FROM json_each(?3))))
        ORDER BY json_extract(body, '$.endedAt') DESC LIMIT 2000
      `).all(since, adapter, JSON.stringify(models)).map(({ effort, model, used }) => ({ effort: effort as string | null, model: model as string, used: JSON.parse(used as string) as Used }));
    },
    /** What turns that ended in this time used, by the effort they were asked for with. */
    effortSums(from: number, to: number, projectId: string | null, its: string | null = null): (Added & { effort: string | null })[] {
      return sql(`
        SELECT coalesce(body ->> '$.effort', chats.options ->> '$.effort') AS effort, coalesce(body ->> '$.adapter', chats.adapter) AS adapter, coalesce(body ->> '$.model', chats.model, chats.options ->> '$.model', '') AS model,
          body ->> '$.byKey' IS NOT NULL AS byKey, count(*) AS turns, sum(json_extract(body, '$.endedAt') - items.at) AS time, coalesce(sum(body ->> '$.used.input'), 0) AS input, coalesce(sum(body ->> '$.used.cacheRead'), 0) AS cacheRead,
          coalesce(sum(body ->> '$.used.cacheWritten'), 0) AS cacheWritten, coalesce(sum(body ->> '$.used.output'), 0) AS output,
          iif(total(iif(body ->> '$.used.price' IS NULL, (body ->> '$.used.input') + (body ->> '$.used.cacheRead') + (body ->> '$.used.cacheWritten') + (body ->> '$.used.output'), 0)) = 0, sum(body ->> '$.used.price'), NULL) AS price
        FROM items JOIN chats ON chats.id = items.chat_id
        WHERE kind = 'turn' AND json_extract(body, '$.endedAt') >= ?1 AND json_extract(body, '$.endedAt') < ?2 AND items.epoch = chats.epoch AND items.at >= chats.created_at AND (?3 IS NULL OR project_id = ?3) AND (?4 IS NULL OR coalesce(body ->> '$.adapter', chats.adapter) = ?4)
        GROUP BY 1, 2, 3, 4
      `).all(from, to, projectId, its).map((row) => ({ ...row, key: '', byKey: row.byKey === 1, warm: 0, cold: 0, lost: 0 }) as unknown as Added & { effort: string | null });
    },
    /** Every chat a goal ever had, and those that helped them. */
    chatsOfGoals: (): Set<string> => new Set(sql(`
      WITH RECURSIVE down (id) AS (SELECT chat_id FROM goal_chats UNION SELECT chats.id FROM chats JOIN down ON parent_chat_id = down.id) SELECT id FROM down
    `).all().map((row) => row.id as string)),
    /** The goal a chat worked on then, or the chat it helps. */
    goalOf(chatId: string, from: number, to: number): string {
      const row = sql(`
        WITH RECURSIVE up (id) AS (SELECT ?1 UNION SELECT parent_chat_id FROM chats JOIN up ON chats.id = up.id WHERE parent_chat_id IS NOT NULL)
        SELECT goals.id FROM goals JOIN goal_chats ON goal_id = goals.id
        WHERE chat_id IN (SELECT id FROM up) AND created_at <= ?3 AND (ended_at IS NULL OR ended_at >= ?2) ORDER BY created_at DESC LIMIT 1
      `).get(chatId, from, to);
      return (row?.id as string) ?? '';
    },
    add({ day, chatId, goalId, model, adapter = null, byKey, time, input, cacheRead, cacheWritten, output, price, warm, cold, lost }: DayPart): void {
      if (price != null) {
        sql(`
          INSERT INTO used_prices VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET tokens = tokens + excluded.tokens, price = price + excluded.price
        `).run(day, chatId, goalId, model, Number(byKey), input + cacheRead + cacheWritten + output, price);
      }
      sql(`
        INSERT INTO used_days VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO UPDATE SET turns = turns + 1, time = time + excluded.time, input = input + excluded.input, cache_read = cache_read + excluded.cache_read,
          cache_written = cache_written + excluded.cache_written, output = output + excluded.output, warm = warm + excluded.warm, cold = cold + excluded.cold, lost = lost + excluded.lost
      `).run(day, chatId, goalId, model, Number(byKey), time, input, cacheRead, cacheWritten, output, warm, cold, lost, adapter);
    },
    /**
     * Another agent goes on in this chat: what was used until now stays with the one before, and the next turn finds none of its cache.
     * shortcut: turns of both with a model of the same name on one day are one sum, which stays with the first; a key with the agent in it would part them.
     */
    leaveTo(chatId: string, before: string, account?: string): void {
      sql('UPDATE used_days SET adapter = ? WHERE chat_id = ? AND adapter IS NULL').run(before, chatId);
      const its = JSON.stringify({ adapter: before, account });
      sql(`UPDATE items SET body = json_patch(body, ?) WHERE chat_id = ? AND kind = 'turn' AND body ->> '$.adapter' IS NULL`).run(its, chatId);
      sql('UPDATE counted SET context = NULL, warm_until = NULL WHERE chat_id = ?').run(chatId);
    },
    setCounted(chatId: string, { seq, model, context, warmUntil }: Counted): void {
      sql('INSERT OR REPLACE INTO counted VALUES (?, ?, ?, ?, ?)').run(chatId, seq, model, context, warmUntil);
    },

    /** By day, those of helpers apart: the key is the day, with a `+` behind it for a helper. */
    byDay: (span: Span): Added[] => added(`day || iif(parent_chat_id IS NULL, '', '+')`, span),
    byProject: (span: Span): Added[] => added('chats.project_id', span),
    /** By day and chat: "2026-12-24 <id>". */
    byChat: (span: Span): Added[] => added(`day || ' ' || chats.id`, span),
    /** By day, all there ever was of these chats; those of helpers have a `+` behind the day as in `byDay`. */
    ofChats: (chatId: string, helperIds: string[]): Added[] =>
      added(`day || iif(chats.id = :chatId, '', '+')`, { from: '', to: '9', projectId: null }, 'chats.id IN (SELECT value FROM json_each(:ids))', { chatId, ids: JSON.stringify([chatId, ...helperIds]) }),
    /** Who called whom: a helper, and the chat it helps. */
    parents: (): Map<string, string> => new Map(sql('SELECT id, parent_chat_id AS parent FROM chats WHERE parent_chat_id IS NOT NULL').all().map((row) => [row.id as string, row.parent as string])),
    byGoal: (span: Span): Added[] => added('goal_id', span, `goal_id <> ''`),

    titles: (): Map<string, string> => new Map(sql('SELECT id, title FROM chats').all().map((row) => [row.id as string, row.title as string])),

    /** Goals that landed and are not noted, with what they brought. */
    unnoted(): (Omit<LandedRound, 'day'>)[] {
      return sql(`
        SELECT goals.id AS goalId, round, ended_at AS at, coalesce((SELECT value ->> '$.commits' FROM settings WHERE scope = goals.id AND name = 'landed'), 0) AS commits,
          count(file.value) AS files, total(file.value ->> '$.added') AS added, total(file.value ->> '$.removed') AS removed
        FROM goals LEFT JOIN json_each((SELECT value FROM settings WHERE scope = goals.id AND name = 'files')) AS file
        WHERE state = 'done' AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = goals.id AND name = 'asIs') AND NOT EXISTS (SELECT 1 FROM landed_rounds WHERE goal_id = goals.id AND landed_rounds.round = goals.round) GROUP BY goals.id
      `).all() as unknown as Omit<LandedRound, 'day'>[];
    },
    note({ goalId, round, day, at, commits, files, added, removed }: LandedRound): void {
      sql('INSERT OR IGNORE INTO landed_rounds VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(goalId, round, day, at, commits, files, added, removed);
    },
    /** The last first; those that changed nothing are left out. */
    landed({ from, to, projectId }: Span): LandedRound[] {
      return sql(`
        SELECT goal_id AS goalId, landed_rounds.round, day, at, commits, files, added, removed FROM landed_rounds JOIN goals ON goals.id = goal_id
        WHERE day BETWEEN :from AND :to AND (:projectId IS NULL OR project_id = :projectId) AND files > 0 ORDER BY at DESC
      `).all({ from, to, projectId }) as unknown as LandedRound[];
    },
    /** How far a meter rose within this time, as its provider told it: also by work outside. */
    rose(adapter: string, meter: string, from: number, to: number): number {
      // One word from before the time as well: the first one within it rose from there.
      const words = sql(`
        SELECT at, share, resets_at AS resetsAt FROM plan_readings WHERE adapter = :adapter AND meter = :meter AND at <= :to
          AND at >= coalesce((SELECT max(at) FROM plan_readings WHERE adapter = :adapter AND meter = :meter AND at < :from), :from) ORDER BY at
      `).all({ adapter, meter, from, to }) as unknown as { at: number; share: number; resetsAt: number | null }[];
      let rose = 0;
      let last: (typeof words)[number] | undefined;
      for (const { at, share, resetsAt: told } of words) {
        const resetsAt = told ?? last?.resetsAt ?? null;
        const later = last && resetsAt !== null && last.resetsAt !== null ? resetsAt - last.resetsAt : 0;
        // Another chat still repeats what it heard before the meter began anew.
        if (later < 0 && at >= resetsAt!) continue;
        // The hour: the end of one and the same window wavers by seconds.
        const isNew = later > 0 && (at >= last!.resetsAt! || (later > 3_600_000 && share < last!.share));
        if (last && at >= from) rose += Math.max(0, share - (isNew ? 0 : last.share));
        last = { at, share, resetsAt };
      }
      return rose;
    },

    /** The turns of these chats as they are now, oldest first. Those that came with the rows of another chat are its own. */
    turnsOf(chatIds: string[]): (Turn & { id: string; how: ItemOf<'turn'>['body']['how']; byKey: boolean; seq: number; effort: string | null; slept?: ItemOf<'turn'>['body']['slept']; context?: number | undefined; counts?: ItemOf<'turn'>['body']['counts'] })[] {
      return sql(`
        SELECT item_id, chat_id, first_seq, coalesce(body ->> '$.effort', options ->> '$.effort') AS effort, coalesce(body ->> '$.adapter', adapter) AS adapter, coalesce(body ->> '$.model', chats.model, options ->> '$.model') AS model, at, body
        FROM items JOIN chats ON chats.id = chat_id
        WHERE chat_id IN (SELECT value FROM json_each(?)) AND items.epoch = chats.epoch AND kind = 'turn' AND at >= created_at ORDER BY at
      `).all(JSON.stringify(chatIds)).map((row) => {
        const { endedAt: to, used, how, slept, context, counts, byKey = false } = JSON.parse(row.body as string) as ItemOf<'turn'>['body'];
        return { id: row.item_id as string, chatId: row.chat_id as string, adapter: row.adapter as string, model: row.model as string | null, from: row.at as number, to, used, how, byKey, seq: row.first_seq as number, effort: row.effort as string | null, slept, context, counts };
      });
    },
    /** When the context of a chat was compacted or begun anew. */
    folds: (chatId: string): { at: number; reason: ItemOf<'folded'>['body']['reason'] }[] =>
      sql(`SELECT at, body ->> '$.reason' AS reason FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'folded' ORDER BY first_seq`).all(chatId, cursorOf(base, chatId).epoch).map((row) => ({ ...row })) as never,
    /** The acts of a chat that changed after this seq, without what they printed; the last ones when there are more than `most`. */
    acts(chatId: string, most: number, after = 0): FlowAct[] {
      const { epoch } = cursorOf(base, chatId);
      return sql(`
        SELECT item_id AS id, chat_id AS chatId, turn_id AS turnId, parent, body ->> '$.act.kind' AS kind, body ->> '$.state' AS state, at AS "from", body ->> '$.endedAt' AS "to",
          substr(coalesce(body ->> '$.act.note', body ->> '$.act.command', body ->> '$.act.path', body ->> '$.act.files[0].path', body ->> '$.act.query', body ->> '$.act.address', body ->> '$.act.title', body ->> '$.act.name', ''), 1, 200) AS text,
          CASE WHEN json_array_length(body, '$.act.files') > 1 THEN (SELECT json_group_array(value ->> '$.path') FROM json_each(body, '$.act.files')) END AS files, body ->> '$.act.model' AS model,
          (SELECT sum(value ->> '$.added') FROM json_each(body, '$.act.files')) AS added, (SELECT sum(value ->> '$.removed') FROM json_each(body, '$.act.files')) AS removed
        FROM items WHERE chat_id = ? AND epoch = ? AND last_seq > ? AND kind = 'act' ORDER BY first_seq DESC LIMIT ?
      `).all(chatId, epoch, after, most).map(({ files, model, added, removed, ...row }) => ({ ...row, ...(model !== null && { model }),...(files !== null && { files: JSON.parse(files as string) }), ...(added !== null && { added }), ...(removed !== null && { removed }) })).reverse() as unknown as FlowAct[];
    },
    /** How far each of these chats has come. */
    stands: (chatIds: string[]): { chatId: string; epoch: number; seq: number }[] => sql('SELECT id AS chatId, epoch, seq FROM chats WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(chatIds)).map((row) => ({ ...row })) as never,
    /** How the last answer of a chat's agent begins; null: it has said nothing. */
    lastSaid(chatId: string): string | null {
      const { epoch } = cursorOf(base, chatId);
      const row = sql(`SELECT substr(body ->> '$.text', 1, 1000) AS text FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'words' AND parent IS NULL AND body ->> '$.who' = 'agent' ORDER BY first_seq DESC LIMIT 1`).get(chatId, epoch);
      return (row?.text as string | undefined) ?? null;
    },
    /** The turns of the person's own chats that came to an end in this time, oldest first; not those nobody asked for anything in. */
    endedIn(from: number, to: number): { chatId: string; at: number; body: ItemOf<'turn'>['body'] }[] {
      return sql(`
        SELECT chat_id AS chatId, json_extract(body, '$.endedAt') AS at, body FROM items JOIN chats ON chats.id = items.chat_id
        WHERE kind = 'turn' AND json_extract(body, '$.endedAt') > ? AND json_extract(body, '$.endedAt') <= ? AND items.epoch = chats.epoch AND items.at >= chats.created_at
          AND parent_chat_id IS NULL AND archived_at IS NULL AND body ->> '$.folds' IS NULL ORDER BY json_extract(body, '$.endedAt')
      `).all(from, to).map(({ body, ...row }) => ({ ...row, body: JSON.parse(body as string) })) as never;
    },
    /** What was written to the agent of a chat, oldest first, each cut short but for what the app told it. */
    written(chatId: string): { itemId: string; seq: number; turnId: string | null; text: string; byApp: number }[] {
      const { epoch } = cursorOf(base, chatId);
      return sql(`
        SELECT item_id AS itemId, first_seq AS seq, turn_id AS turnId, substr(ltrim(body ->> '$.text', char(9, 10, 13, 32)), 1, iif(body ->> '$.from' = 'app', 20000, 800)) AS text, body ->> '$.from' IS 'app' AS byApp
        FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'words' AND parent IS NULL AND body ->> '$.who' = 'person' ORDER BY first_seq
      `).all(chatId, epoch).map((row) => ({ ...row, ...(!row.byApp && { text: wordsOf(row.text as string).slice(0, 400) }) })) as unknown as { itemId: string; seq: number; turnId: string | null; text: string; byApp: number }[];
    },
    /** What the acts of a chat did to files, oldest first, without the lines themselves. */
    changes(chatId: string): { turnId: string; changes: Omit<FileChange, 'diff'>[] }[] {
      return sql(`
        SELECT turn_id AS turnId, (SELECT json_group_array(json_remove(value, '$.diff') ORDER BY key) FROM json_each(body, '$.act.files')) AS changes
        FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'act' AND turn_id IS NOT NULL AND body ->> '$.act.kind' = 'change' AND body ->> '$.state' = 'ok' ORDER BY first_seq
      `).all(chatId, cursorOf(base, chatId).epoch).map((row) => ({ turnId: row.turnId as string, changes: JSON.parse(row.changes as string) }));
    },
    /**
     * Every question of these times that came before a person: what the core answered itself did not, nor what the agent of a helper's parent did.
     * `text` is the command, or the name of the tool.
     */
    asks(from: number, to: number): { chatId: string; projectId: string; adapter: string; kind: Asked['most'][number]['kind']; text: string; from: number; to: number | null }[] {
      return sql(`
        SELECT asks.chat_id AS chatId, chats.project_id AS projectId, chats.adapter, iif(ask ->> '$.kind' = 'permission', ask ->> '$.act.kind', ask ->> '$.kind') AS kind,
          coalesce(ask ->> '$.act.command', ask ->> '$.act.name', '') AS text, asked_at AS "from", ${waitedTo} AS "to"
        FROM asks JOIN chats ON chats.id = asks.chat_id
        WHERE asked_at >= ? AND asked_at < ? AND (answered_by IS NULL OR (answered_by <> 'CinderTrack' AND answered_by NOT LIKE 'the agent of "%'))
      `).all(from, to).map((row) => ({ ...row })) as unknown as ReturnType<typeof this.asks>;
    },
    /** Every use of a tool in this time. shortcut: each act of the chats that changed since is looked at, 0.15 s for 50,000; an index by time, once two weeks hold many more. */
    tools(from: number, to: number, projectId: string | null, adapter: string | null): { at: number; kind: string; state: string }[] {
      return sql(`
        SELECT at, body ->> '$.act.kind' AS kind, body ->> '$.state' AS state FROM chats JOIN items ON items.chat_id = chats.id AND items.epoch = chats.epoch
        WHERE (chats.changed_at >= ?1 OR chats.state <> 'resting') AND kind = 'act' AND at >= ?1 AND at < ?2 AND at >= created_at AND (?3 IS NULL OR project_id = ?3) AND (?4 IS NULL OR adapter = ?4)
      `).all(from, to, projectId, adapter).map((row) => ({ ...row })) as never;
    },
    /** When the computer slept, as the turns that were not over by then know it. */
    sleeps(since: number): Pause[] {
      return sql(`
        SELECT DISTINCT value ->> '$.from' AS "from", value ->> '$.to' AS "to" FROM items, json_each(body, '$.slept')
        WHERE kind = 'turn' AND (json_extract(body, '$.endedAt') > ? OR json_extract(body, '$.endedAt') IS NULL)
      `).all(since).map((row) => ({ ...row })) as unknown as Pause[];
    },
  };
}
