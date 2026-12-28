import type { Item, ItemOf } from '../../protocol/items.ts';
import { chatTable, type Chat, type NewChat } from './chats.ts';
import { settleWords } from './items.ts';
import type { Base } from './open.ts';
import { dropWords } from './outside-words.ts';
import { tableOf } from './table.ts';

/** A chat that was begun in the agent's own program, as it was found. Its rows are not here: they are read from its file. */
export interface OutsideRow {
  adapter: string;
  agentSession: string;
  folder: string;
  title: string | null;
  /** `title` is a name the agent gave, and not the first words. */
  named: boolean;
  /** The name a person gave it here. It stays, whatever the agent writes. */
  ownTitle: string | null;
  file: string;
  size: number;
  /** How large the file was when its rows became ours; null: they did not. */
  readTo: number | null;
  createdAt: number;
  changedAt: number;
}
export type FoundRow = Omit<OutsideRow, 'ownTitle' | 'readTo'>;

const isNotOurs = `NOT EXISTS (SELECT 1 FROM own_sessions WHERE adapter = found.adapter AND agent_session = found.agent_session)`;

/** What was read of the course of a chat: its rows, up to which seq they reach, and how large the file was. */
export interface Course extends Pick<Chat, 'seq' | 'model' | 'context'> {
  rows: Iterable<Item>;
  readTo: number;
}

export function outsideOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = tableOf<OutsideRow>(base, 'outside_chats', {
    adapter: 'plain',
    agentSession: 'plain',
    folder: 'plain',
    title: 'plain',
    named: 'bool',
    ownTitle: 'plain',
    file: 'plain',
    size: 'plain',
    readTo: 'plain',
    createdAt: 'plain',
    changedAt: 'plain',
  });

  function get(adapter: string, agentSession: string): OutsideRow | null {
    const row = sql('SELECT * FROM outside_chats WHERE adapter = ? AND agent_session = ?').get(adapter, agentSession);
    return row ? table.read(row) : null;
  }

  /** True: something of it is new. A name of the agent takes the place of first words, and never the other way round. */
  function put(found: FoundRow): boolean {
    const old = get(found.adapter, found.agentSession);
    const keeps = old?.named && !found.named ? { title: old.title, named: true } : {};
    const now = { ...found, ...keeps };
    if (old && (Object.keys(now) as (keyof FoundRow)[]).every((name) => old[name] === now[name])) return false;
    sql(`
      INSERT INTO outside_chats (adapter, agent_session, folder, title, named, file, size, created_at, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (adapter, agent_session) DO UPDATE SET folder = excluded.folder, title = excluded.title, named = excluded.named,
        file = excluded.file, size = excluded.size, created_at = excluded.created_at, changed_at = excluded.changed_at
    `).run(now.adapter, now.agentSession, now.folder, now.title, Number(now.named), now.file, now.size, now.createdAt, now.changedAt);
    return true;
  }

  function keepRows(chatId: string, adapter: string, agentSession: string, { rows, readTo }: Course): void {
    const add = sql(`
      INSERT INTO items (chat_id, epoch, item_id, first_seq, last_seq, at, turn_id, parent, kind, body, open) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const { itemId, firstSeq, lastSeq, at, turnId, parent, kind, body } of rows) {
      add.run(chatId, itemId, firstSeq, lastSeq, at, turnId, parent, kind, JSON.stringify(body), Number(kind === 'words'));
    }
    settleWords(base, chatId, 1);
    // The search has them from the rows now.
    for (const { adapter: its, session } of sql('SELECT adapter, agent_session AS session FROM own_sessions WHERE chat_id = ?').all(chatId)) dropWords(base, its as string, session as string);
    sql('UPDATE outside_chats SET read_to = ? WHERE adapter = ? AND agent_session = ?').run(readTo, adapter, agentSession);
  }

  /**
   * The sessions whose course this chat still lacks: it was put here with them alone, and its rows are read when somebody opens it. A chat may have
   * had several, also of different agents, one after the other: each has its line in `own_sessions`. The last here is the one it goes on with; a chat
   * that lost its folder has forgotten it, and then it is the one that was put in last. Empty: it has its rows, or began here.
   */
  function partsOf(chatId: string): { adapter: string; agentSession: string }[] {
    return sql(`
      SELECT own_sessions.adapter AS adapter, own_sessions.agent_session AS agentSession FROM chats JOIN own_sessions ON chat_id = chats.id
      WHERE chats.id = ? AND epoch = 0 AND run_id IS NULL AND start IS NULL
      ORDER BY own_sessions.adapter IS chats.adapter AND own_sessions.agent_session IS chats.agent_session, own_sessions.rowid
    `).all(chatId).map((row) => ({ ...row })) as never;
  }
  const waitsFor = (chatId: string): string | null => partsOf(chatId).at(-1)?.agentSession ?? null;

  /** The turns of a chat that were not over at this moment, with the agent and with what the person wrote in each. */
  function turnsSince(chatId: string, at: number): { itemId: string; adapter: string; from: number; to: number | null; how: ItemOf<'turn'>['body']['how']; words: string[] }[] {
    return sql(`
      SELECT turn.item_id AS itemId, coalesce(turn.body ->> '$.adapter', chats.adapter) AS adapter, turn.at AS "from", turn.body ->> '$.endedAt' AS "to", turn.body ->> '$.how' AS how,
        (SELECT json_group_array(said.body ->> '$.text') FROM items AS said WHERE said.chat_id = turn.chat_id AND said.epoch = turn.epoch AND said.turn_id = turn.item_id AND said.kind = 'words' AND said.body ->> '$.who' = 'person') AS words
      FROM items AS turn JOIN chats ON chats.id = turn.chat_id AND chats.epoch = turn.epoch
      WHERE turn.chat_id = ? AND turn.kind = 'turn' AND coalesce(turn.body ->> '$.endedAt', ?2) >= ?2
    `).all(chatId, at).map((row) => ({ ...row, words: JSON.parse(row.words as string) })) as never;
  }

  return {
    get,
    waitsFor,
    partsOf,
    turnsSince,
    /** So far the agent's file of this session stands in the rows of its chat, or is known to be the chat's own work. */
    readUpTo(found: FoundRow, readTo: number): void {
      inOne(() => {
        put(found);
        sql('UPDATE outside_chats SET read_to = ? WHERE adapter = ? AND agent_session = ?').run(readTo, found.adapter, found.agentSession);
      });
    },
    /**
     * Puts rows behind those of a chat in which no turn runs: what was said in it in the agent's own program. False: something began here meanwhile, or
     * it has no such session any more, and nothing was put. `isStale`: a runner that lives does not know of it, and the next message needs a new one.
     */
    goOn(chatId: string, agentSession: string, rows: Item[], isStale: boolean): boolean {
      return inOne(() => {
        const chat = sql('SELECT * FROM chats WHERE id = ?').get(chatId);
        const { epoch, seq, turnId, agentSession: now, changedAt, runOver, runStale } = chat ? chatTable(base).read(chat) : ({} as Chat);
        if (!chat || turnId !== null || now !== agentSession) return false;
        const add = sql('INSERT OR IGNORE INTO items (chat_id, epoch, item_id, first_seq, last_seq, at, turn_id, parent, kind, body, open) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        rows.forEach(({ itemId, at, turnId: turn, parent, kind, body }, index) =>
          add.run(chatId, epoch, itemId, seq + index + 1, seq + index + 1, at, turn, parent, kind, JSON.stringify(body), Number(kind === 'words')));
        settleWords(base, chatId, epoch);
        chatTable(base).change(chatId, { seq: seq + rows.length, changedAt: Math.max(changedAt, ...rows.map(({ at }) => at)), runStale: runStale || (isStale && !runOver) });
        tell({ chats: [chatId], rows: [{ chatId, epoch, itemIds: rows.map(({ itemId }) => itemId), grown: [] }] });
        return true;
      });
    },
    put,
    name(adapter: string, agentSession: string, title: string | null): boolean {
      return sql('UPDATE outside_chats SET own_title = ? WHERE adapter = ? AND agent_session = ?').run(title, adapter, agentSession).changes === 1n;
    },
    remove(adapter: string, agentSession: string): void {
      if (sql(`DELETE FROM outside_chats AS found WHERE adapter = ? AND agent_session = ? AND ${isNotOurs}`).run(adapter, agentSession).changes === 1n) inOne(() => dropWords(base, adapter, agentSession));
    },
    filesOf(adapter: string): Pick<OutsideRow, 'agentSession' | 'file'>[] {
      return sql(`SELECT agent_session AS agentSession, file FROM outside_chats AS found WHERE adapter = ? AND ${isNotOurs}`).all(adapter) as never;
    },
    /** The chat of ours that goes on with this session, or did so before it was taken back to an earlier place. */
    ownerOf(adapter: string, agentSession: string): string | null {
      const row = sql('SELECT chat_id FROM own_sessions WHERE adapter = ? AND agent_session = ?').get(adapter, agentSession);
      return (row?.chat_id as string | undefined) ?? null;
    },
    /** Every session this chat ever had: whoever deletes the chat has to remember all of them, or the older ones come back as outside chats. */
    sessionsOf(chatId: string): string[] {
      return sql('SELECT agent_session FROM own_sessions WHERE chat_id = ? ORDER BY rowid').all(chatId).map((row) => row.agent_session as string);
    },
    /**
     * Those that are not ours, the last changed first. A file in the folder of a chat of ours that is just beginning, or beginning anew from an
     * earlier place, may be that chat's own, whose id has not been told yet: it is held back until then.
     */
    list(): OutsideRow[] {
      // Those that begin are looked for once, and not for each of a thousand files.
      return sql(`
        WITH beginning AS MATERIALIZED (
          SELECT adapter, folder, coalesce(since, outbox.at) AS at FROM chats LEFT JOIN outbox ON chat_id = chats.id AND how = 'send' AND outbox.state = 'going'
          WHERE (agent_session IS NULL OR resume_from IS NOT NULL) AND (chats.state IN ('working', 'asking') OR outbox.id IS NOT NULL)
        )
        SELECT * FROM outside_chats AS found
        WHERE ${isNotOurs}
          AND NOT EXISTS (SELECT 1 FROM beginning WHERE adapter = found.adapter AND folder = found.folder AND found.created_at >= beginning.at - 60000)
        ORDER BY changed_at DESC
      `).all().map(table.read);
    },
    /** Makes it a chat of ours, with these rows in a new epoch, all of it or nothing. */
    takeIn(chat: NewChat & { agentSession: string }, course: Course): void {
      inOne(() => {
        const { seq, model, context } = course;
        chatTable(base).add({ changedAt: chat.createdAt, ...chat, model, context, epoch: 1, seq } as Partial<Chat>);
        keepRows(chat.id, chat.adapter, chat.agentSession, course);
        tell({ chats: [chat.id] });
      });
    },
    /** Gives a chat that waits for it the course of its session, in a new epoch. False: it was deleted or begun meanwhile, and stays as it is. */
    fillIn(chatId: string, agentSession: string, course: Course): boolean {
      return inOne(() => {
        if (waitsFor(chatId) !== agentSession) return false;
        const { adapter, model, context } = chatTable(base).read(sql('SELECT * FROM chats WHERE id = ?').get(chatId)!);
        chatTable(base).change(chatId, { epoch: 1, seq: course.seq, model: course.model ?? model, context: course.context ?? context });
        keepRows(chatId, adapter, agentSession, course);
        tell({ chats: [chatId], rows: [{ chatId, epoch: 1, itemIds: [], grown: [] }] });
        return true;
      });
    },
  };
}
