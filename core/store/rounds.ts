import type { ItemOf } from '../../protocol/items.ts';
import type { RoundRun, Schedule } from '../../protocol/rounds.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** Work that begins by itself, as its row holds it. */
export interface ScheduleRow extends Omit<Schedule, 'isOver' | 'next' | 'running' | 'last' | 'runs' | 'used' | 'refusedCalls'> {
  nextAt: number | null;
  countsFrom: number;
  secret: string | null;
  /** What GitHub had to tell that is known already. */
  marks: string[] | null;
  /** By day and reason. */
  refusals: Record<string, Record<string, number>>;
  /** All that began and are over, also those that are not kept any more. */
  total: { runs: number; share: number | null; tokens: number };
}

export interface RunRow extends Pick<RoundRun, 'id' | 'why' | 'dueAt' | 'state' | 'how' | 'note' | 'chatId' | 'goalId' | 'goalRound' | 'refused' | 'changed' | 'found' | 'files' | 'beganAt' | 'endedAt'> {
  scheduleId: string;
  event: string | null;
  callNumber: string | null;
  /** `base`: the commit it was cut at. `note`: why the newest code could not be fetched. */
  place: { folder: string; branch: string | null; cutFrom: string | null; base: string | null; note: string | null } | null;
  messageId: string | null;
  wasUnread: boolean;
  usedShare: number | null;
  usedTokens: number;
}
export type NewRun = Pick<RunRow, 'id' | 'scheduleId' | 'why' | 'dueAt' | 'state'> & Partial<RunRow>;

/** So many of each schedule are kept. */
export const keptRuns = 200;
const callsKnownFor = 7 * 24 * 60 * 60_000;

export function schedulesOf(base: Base) {
  const { sql } = base;
  const table = tableOf<ScheduleRow>(base, 'schedules', {
    id: 'plain',
    projectId: 'plain',
    name: 'plain',
    prompt: 'plain',
    adapter: 'plain',
    options: 'json',
    begins: 'json',
    zone: 'plain',
    opens: 'json',
    ownFolder: 'bool',
    quiet: 'bool',
    checkFirst: 'plain',
    lateMinutes: 'plain',
    cap: 'plain',
    until: 'json',
    isOn: 'bool',
    paused: 'json',
    nextAt: 'plain',
    countsFrom: 'plain',
    secret: 'sealed',
    marks: 'json',
    trouble: 'plain',
    refusals: 'json',
    total: 'json',
    proposal: 'json',
    createdAt: 'plain',
    changedAt: 'plain',
  });
  return {
    add: table.add,
    change: table.change,
    get(id: string): ScheduleRow | null {
      const row = sql('SELECT * FROM schedules WHERE id = ?').get(id);
      return row ? table.read(row) : null;
    },
    /** What comes next first, what is off last. */
    list(): ScheduleRow[] {
      return sql('SELECT * FROM schedules ORDER BY is_on DESC, next_at IS NULL, next_at, created_at DESC').all().map(table.read);
    },
    /** Those whose time has come. */
    due(at: number): ScheduleRow[] {
      return sql('SELECT * FROM schedules WHERE is_on = 1 AND next_at <= ? ORDER BY next_at').all(at).map(table.read);
    },
    /** Null: no clock begins any of those that are on. */
    nextAt: (): number | null => sql('SELECT min(next_at) AS at FROM schedules WHERE is_on = 1').get()!.at as number | null,
    /** Its runs go with it, its chats stay. */
    remove: (id: string): boolean => sql('DELETE FROM schedules WHERE id = ?').run(id).changes === 1n,
  };
}

export function scheduleRunsOf(base: Base) {
  const { sql, inOne } = base;
  const table = tableOf<RunRow>(base, 'schedule_runs', {
    id: 'plain',
    scheduleId: 'plain',
    why: 'plain',
    dueAt: 'plain',
    state: 'plain',
    how: 'plain',
    note: 'plain',
    event: 'plain',
    callNumber: 'plain',
    place: 'json',
    chatId: 'plain',
    messageId: 'plain',
    goalId: 'plain',
    goalRound: 'plain',
    wasUnread: 'bool',
    refused: 'plain',
    changed: 'bool',
    found: 'plain',
    files: 'json',
    usedShare: 'plain',
    usedTokens: 'plain',
    beganAt: 'plain',
    endedAt: 'plain',
  });
  /** `bool` reads NULL as no. */
  const read = (row: Record<string, unknown>): RunRow => ({ ...table.read(row), ...(row.changed === null && { changed: null }) });
  const newestFirst = 'ORDER BY due_at DESC, rowid DESC';

  return {
    /** What is older than the last 200 goes, but not a call whose number may still come a second time. */
    add(run: NewRun): void {
      inOne(() => {
        table.add(run);
        sql(`
          DELETE FROM schedule_runs WHERE schedule_id = ?1 AND state = 'over' AND (call_number IS NULL OR due_at < ?2)
            AND id NOT IN (SELECT id FROM schedule_runs WHERE schedule_id = ?1 ${newestFirst} LIMIT ${keptRuns})
        `).run(run.scheduleId, run.dueAt - callsKnownFor);
      });
    },
    change: table.change,
    get(id: string): RunRow | null {
      const row = sql('SELECT * FROM schedule_runs WHERE id = ?').get(id);
      return row ? read(row) : null;
    },
    ofSchedule: (scheduleId: string, limit = keptRuns): RunRow[] => sql(`SELECT * FROM schedule_runs WHERE schedule_id = ? ${newestFirst} LIMIT ?`).all(scheduleId, limit).map(read),
    /** All that are not over, in the order they came. */
    open: (): RunRow[] => sql(`SELECT * FROM schedule_runs WHERE state <> 'over' ORDER BY due_at, rowid`).all().map(read),
    hasCall: (scheduleId: string, number: string): boolean => sql('SELECT 1 FROM schedule_runs WHERE schedule_id = ? AND call_number = ?').get(scheduleId, number) !== undefined,
    /** This chat with all its helpers, and theirs. */
    family(chatId: string): Set<string> {
      const rows = sql(`
        WITH RECURSIVE family (id) AS (SELECT ? UNION SELECT chats.id FROM chats JOIN family ON chats.parent_chat_id = family.id) SELECT id FROM family
      `).all(chatId);
      return new Set(rows.map((row) => row.id as string));
    },
    /** How the last turn of a chat ended, and what its agent said after the last thing it did. */
    lastTurn(chatId: string): { how: ItemOf<'turn'>['body']['how']; error: { code: string; text: string } | null; words: string } | null {
      const turn = sql(`
        SELECT item_id, items.epoch, body FROM items JOIN chats ON chats.id = items.chat_id
        WHERE chat_id = ? AND items.epoch = chats.epoch AND kind = 'turn' ORDER BY first_seq DESC LIMIT 1
      `).get(chatId);
      if (!turn) return null;
      const { how, error = null } = JSON.parse(turn.body as string) as ItemOf<'turn'>['body'];
      const said = sql(`
        SELECT body ->> '$.text' AS text FROM items
        WHERE chat_id = ?1 AND epoch = ?2 AND turn_id = ?3 AND kind = 'words' AND parent IS NULL AND body ->> '$.who' = 'agent'
          AND first_seq > (SELECT coalesce(max(first_seq), 0) FROM items WHERE chat_id = ?1 AND epoch = ?2 AND turn_id = ?3 AND kind = 'act' AND parent IS NULL)
        ORDER BY first_seq
      `).all(chatId, turn.epoch!, turn.item_id!);
      return { how, error, words: said.map((row) => row.text).join('\n\n').trim() };
    },
    /** Somebody wrote in this chat besides the app and this message. */
    wasWritten(chatId: string, messageId: string): boolean {
      return sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id <> ? AND how IN ('send', 'steer') AND state <> 'back' AND message ->> '$.from' IS NOT 'app' LIMIT 1`).get(chatId, messageId) !== undefined;
    },
    lastWarning(chatId: string): string | null {
      const row = sql(`SELECT body ->> '$.text' AS text FROM items WHERE chat_id = ? AND kind = 'said' AND body ->> '$.level' = 'warning' ORDER BY first_seq DESC LIMIT 1`).get(chatId);
      return (row?.text as string) ?? null;
    },
  };
}
