import type { Base } from './open.ts';
import { dropWords } from './outside-words.ts';

const these = 'IN (SELECT value FROM json_each(?))';

/** Chats that a person deleted for good. */
export function deletedOf(base: Base) {
  const { sql, inOne, tell } = base;
  const idsOf = (query: string, ids: string[]) => sql(query).all(JSON.stringify(ids)).map((row) => row.id as string);
  const familyOf = (chatId: string): string[] =>
    sql(`
      WITH RECURSIVE family (id, depth) AS (SELECT ?, 0 UNION ALL SELECT chats.id, depth + 1 FROM chats JOIN family ON parent_chat_id = family.id)
      SELECT id FROM family ORDER BY depth, id
    `).all(chatId).map((row) => row.id as string);

  return {
    /** The chat, and all that were begun for it: what is deleted with it. Those above come before those below. */
    familyOf,
    /**
     * Everything that is known of these chats and of the goals they lead, but for the agents' names of the conversations: by those they are not taken
     * for chats of somebody else. Surfaces that a person pinned stay with the project.
     * shortcut: all at once, which holds everybody up for 20 ms with 5,000 rows and 0.3 s with 50,000; in bites once chats get longer than that.
     */
    delete(chatIds: string[], at: number): void {
      inOne(() => {
        const goalIds = idsOf(`SELECT id FROM goals WHERE lead_chat_id ${these}`, chatIds);
        const surfaceIds = idsOf(`SELECT id FROM surfaces WHERE pinned = 0 AND chat_id ${these}`, chatIds);
        const pinnedIds = idsOf(`SELECT id FROM surfaces WHERE pinned = 1 AND chat_id ${these}`, chatIds);
        const [chats, goals, surfaces, pinned] = [chatIds, goalIds, surfaceIds, pinnedIds].map((ids) => JSON.stringify(ids)) as [string, string, string, string];
        const run = (statement: string, ids: string) => void sql(statement).run(ids);

        run(`DELETE FROM surface_deeds WHERE surface_id ${these}`, surfaces);
        run(`DELETE FROM surface_deeds WHERE chat_id ${these}`, chats);
        for (const table of ['surface_versions', 'surface_data', 'surface_bindings']) run(`DELETE FROM ${table} WHERE surface_id ${these}`, surfaces);
        run(`DELETE FROM surfaces WHERE id ${these}`, surfaces);
        run(`UPDATE surface_versions SET by_chat = NULL WHERE by_chat ${these}`, chats);
        run(`UPDATE surfaces SET chat_id = NULL WHERE id ${these}`, pinned);
        run(`UPDATE surfaces SET goal_id = NULL WHERE goal_id ${these}`, goals);
        // They work in the project's folder from now on, and a command was agreed to for the folder of the chat.
        run(`UPDATE surface_bindings SET state = 'asked', agreed_at = NULL WHERE does ->> '$.type' = 'command' AND state <> 'refused' AND surface_id ${these}`, pinned);

        run(`DELETE FROM proofs WHERE goal_id ${these}`, goals);
        run(`UPDATE proofs SET chat_id = NULL WHERE chat_id ${these}`, chats);
        run(`DELETE FROM goal_chats WHERE goal_id ${these}`, goals);
        run(`DELETE FROM goal_chats WHERE chat_id ${these}`, chats);
        run(`UPDATE schedule_runs SET goal_id = NULL WHERE goal_id ${these}`, goals);
        run(`UPDATE schedule_runs SET chat_id = NULL WHERE chat_id ${these}`, chats);
        // Rounds of a goal may have been worked on in chats that stay: what they used stays with them.
        for (const table of ['used_days', 'used_prices', 'counted']) run(`DELETE FROM ${table} WHERE chat_id ${these}`, chats);
        const sums = ['turns', 'time', 'input', 'cache_read', 'cache_written', 'output', 'warm', 'cold', 'lost'];
        run(`
          INSERT INTO used_days (day, chat_id, goal_id, model, by_key, adapter, ${sums.join(', ')})
          SELECT day, chat_id, '', model, by_key, max(adapter), ${sums.map((one) => `sum(${one})`).join(', ')} FROM used_days WHERE goal_id ${these} GROUP BY day, chat_id, model, by_key
          ON CONFLICT DO UPDATE SET adapter = coalesce(adapter, excluded.adapter), ${sums.map((one) => `${one} = ${one} + excluded.${one}`).join(', ')}
        `, goals);
        run(`
          INSERT INTO used_prices SELECT day, chat_id, '', model, by_key, sum(tokens), sum(price) FROM used_prices WHERE goal_id ${these} GROUP BY day, chat_id, model, by_key
          ON CONFLICT DO UPDATE SET tokens = tokens + excluded.tokens, price = price + excluded.price
        `, goals);
        for (const table of ['used_days', 'used_prices']) run(`DELETE FROM ${table} WHERE goal_id ${these}`, goals);
        run(`DELETE FROM landed_rounds WHERE goal_id ${these}`, goals);
        run(`DELETE FROM api_events WHERE goal_id ${these}`, goals);
        run(`DELETE FROM api_goals WHERE id ${these}`, goals);
        run(`DELETE FROM helper_news WHERE helper_id ${these}`, chats);
        run(`DELETE FROM helpers WHERE id ${these}`, chats);
        run(`UPDATE helpers SET goal_id = NULL WHERE goal_id ${these}`, goals);
        run(`DELETE FROM goals WHERE id ${these}`, goals);

        run(`DELETE FROM texts WHERE rowid IN (SELECT id FROM items WHERE kind = 'words' AND chat_id ${these})`, chats);
        for (const table of ['items', 'outbox', 'asks', 'drafts', 'credit_chats', 'made_files', 'proposals']) run(`DELETE FROM ${table} WHERE chat_id ${these}`, chats);
        run(`DELETE FROM settings WHERE scope ${these}`, JSON.stringify([...chatIds, ...goalIds]));
        run(`DELETE FROM acts_done WHERE about ${these}`, JSON.stringify([...chatIds, ...goalIds, ...surfaceIds]));

        sql(`INSERT OR REPLACE INTO forgotten_sessions (adapter, agent_session, at) SELECT adapter, agent_session, ?2 FROM own_sessions WHERE chat_id IN (SELECT value FROM json_each(?1))`).run(chats, at);
        for (const { adapter, session } of sql(`SELECT adapter, agent_session AS session FROM own_sessions WHERE chat_id ${these}`).all(chats)) dropWords(base, adapter as string, session as string);
        for (const id of [...chatIds, ...surfaceIds]) sql('INSERT INTO deleted (id, at) VALUES (?, ?)').run(id, at);
        run(`DELETE FROM chats WHERE id ${these}`, chats);
        tell({ chats: chatIds, goals: goalIds, surfaces: [...surfaceIds, ...pinnedIds] });
      });
    },
    has: (id: string): boolean => sql('SELECT 1 FROM deleted WHERE id = ?').get(id) !== undefined,
    /** Those whose files may still be there. */
    withFiles: (): string[] => sql('SELECT id FROM deleted WHERE files_gone = 0').all().map((row) => row.id as string),
    filesGone: (id: string): void => void sql('UPDATE deleted SET files_gone = 1 WHERE id = ?').run(id),
    /** Whether it was a chat of ours that a person deleted, and nothing was said in it since. */
    isForgotten(adapter: string, agentSession: string, changedAt: number): boolean {
      return sql('SELECT 1 FROM forgotten_sessions WHERE adapter = ? AND agent_session = ? AND at >= ?').get(adapter, agentSession, changedAt) !== undefined;
    },
  };
}
