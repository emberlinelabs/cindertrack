import { newId } from '../../protocol/ids.ts';
import type { Outgoing, RunnerCommand } from '../../protocol/commands.ts';
import type { Base } from './open.ts';

/**
 * `waiting`: a person can still change it. `going`: it is for the runner, who has not said yet that it is carried out. `given`: the agent has
 * the message, but nothing shows that it read it. `gone`: it was read. `back`: whoever wrote it has taken it back.
 */
export type OutboxState = 'waiting' | 'going' | 'given' | 'gone' | 'back';

/** Something on its way to a runner. A runner carries out one `key` once; what came back and goes again has a new one. */
export interface Telling {
  id: string;
  key: string;
  /** How often it came back. */
  tries: number;
  command: RunnerCommand;
}
/** All but a message of a person. */
export type Order = Exclude<RunnerCommand, { type: 'send' | 'steer' }>;

const isMessage = `how IN ('send', 'steer')`;
const isUnderWay = `${isMessage} AND state IN ('going', 'given')`;
export const isWaiting = `state = 'waiting' AND ${isMessage}`;
/** What a person sees of the queue: every message until its row is there, first those that are on their way. */
export const inQueue = `${isMessage} AND state IN ('going', 'given', 'waiting')`;
/** Of these, what went into the turn that runs. */
export const inTurn = `how = 'steer' AND state IN ('going', 'given')`;
export const queueOrder = `state = 'waiting', place`;
/** There is a turn, after the message was given, of which this is true. */
const hasTurn = (what: string) => `EXISTS (
  SELECT 1 FROM items JOIN chats ON chats.id = items.chat_id
  WHERE items.chat_id = outbox.chat_id AND items.epoch = chats.epoch AND items.kind = 'turn' AND ${what}
)`;
const beganAfter = 'items.first_seq > outbox.given_seq';
/** Given, and its turn has not begun: an agent that is not there has to start first. */
export const beforeItsTurn = `((state = 'going' AND ${isMessage}) OR (state = 'given' AND how = 'send' AND NOT ${hasTurn(beganAfter)}))`;

/** What goes to a runner. A message that is gone stays, so that the same one sent again is known. */
export function outboxOf({ sql, inOne, tell }: Base) {
  const messages = (rows: Record<string, unknown>[]) => rows.map((row) => JSON.parse(row.message as string) as Outgoing);

  /** Runs a write and tells of the chat if it changed something. */
  function write(chatId: string, work: () => boolean): boolean {
    return inOne(() => {
      const changed = work();
      if (changed) tell({ chats: [chatId] });
      return changed;
    });
  }

  function toTelling(row: Record<string, unknown>): Telling {
    const { type, ...rest } = { type: row.how, ...JSON.parse(row.message as string) };
    // Known only in here: to a runner, and to the pages (`chats.lines`), words are a person's where nothing is said.
    if (rest.from === 'person') delete rest.from;
    const command = type === 'send' || type === 'steer' ? { type, message: rest } : { type, ...rest };
    return { id: row.id as string, key: `${row.id}#${row.tries}`, tries: row.tries as number, command };
  }

  function insert(chatId: string, id: string, how: RunnerCommand['type'], message: object, state: OutboxState, at: number): boolean {
    return write(chatId, () =>
      sql(`
        INSERT INTO outbox (chat_id, id, place, how, message, state, given_seq, at, not_before)
        SELECT :chatId, :id, coalesce(max(place), 0) + 1, :how, :message, :state, (SELECT seq FROM chats WHERE id = :chatId), :at, :message ->> '$.later.at'
        FROM outbox WHERE chat_id = :chatId
        -- Taken back, changed and sent again under the same id: it is a message of its own.
        ON CONFLICT (chat_id, id) DO UPDATE SET
          place = excluded.place, message = excluded.message, state = excluded.state, given_seq = excluded.given_seq, tries = tries + 1, recalled = 0, at = excluded.at,
          not_before = excluded.not_before
          WHERE state = 'back'
      `).run({ chatId, id, how, message: JSON.stringify(message), state, at }).changes === 1n);
  }

  const how = `json_extract(items.body, '$.how')`;

  /** Back to the front of the queue, in their old order; without `ids` all that no row shows. */
  function giveBack(chatId: string, ids?: string[]): void {
    write(chatId, () => {
      const its = sql(`SELECT id FROM outbox WHERE chat_id = ? AND ${isUnderWay} ORDER BY place`).all(chatId);
      const back = its.map((row) => row.id as string).filter((id) => !ids || ids.includes(id));
      const first = sql(`SELECT coalesce(min(place), 0) AS place FROM outbox WHERE chat_id = ? AND ${isWaiting}`).get(chatId)!.place as number;
      for (const [index, id] of back.entries()) {
        sql(`
          UPDATE outbox SET state = 'waiting', how = 'send', tries = tries + 1, given_seq = NULL, recalled = 0, place = ? WHERE chat_id = ? AND id = ?
        `).run(first - back.length + index, chatId, id);
      }
      return back.length > 0;
    });
  }

  const isStopped = (chatId: string): boolean => sql('SELECT 1 FROM chats WHERE id = ? AND queue_held = 2').get(chatId) !== undefined;

  return {
    /** Puts it at the end. False: a message with this id was sent before. */
    add: (chatId: string, message: Outgoing, at: number): boolean => insert(chatId, message.id, 'send', message, 'waiting', at),
    /** Anything else a runner has to do. `waiting`: it is not to be told yet. */
    command(chatId: string, { type, ...rest }: Order, at: number, state: 'going' | 'waiting' = 'going'): string {
      // Each Stop goes to the runner, also right after another: a message may have gone between the two.
      if (type === 'stop') sql(`UPDATE outbox SET recalled = 1 WHERE chat_id = ? AND ${isUnderWay}`).run(chatId);
      const id = `${type}:${newId()}`;
      insert(chatId, id, type, rest, state, at);
      return id;
    },
    /** The message whose turn it is; while the queue is held only one whose own time has come. It may be one that somebody is changing. */
    first(chatId: string): Outgoing | null {
      return messages(sql(`
        SELECT message FROM outbox WHERE chat_id = ?1 AND ${isWaiting}
          AND (not_before = 0 OR (not_before IS NULL AND (SELECT queue_held FROM chats WHERE id = ?1) = 0)) ORDER BY place LIMIT 1
      `).all(chatId))[0] ?? null;
    },
    /** The same, if it may go now. */
    next(chatId: string): Outgoing | null {
      const first = this.first(chatId);
      return first?.changing ? null : first;
    },
    /** Those that somebody is changing. */
    listChanging: (): { chatId: string; id: string }[] =>
      sql(`SELECT chat_id, id FROM outbox WHERE ${isWaiting} AND message ->> '$.changing' IS NOT NULL`).all().map((row) => ({ chatId: row.chat_id as string, id: row.id as string })),
    changingOf: (chatId: string, id: string): string | null =>
      (sql(`SELECT message ->> '$.changing' AS page FROM outbox WHERE chat_id = ? AND id = ? AND ${isWaiting}`).get(chatId, id)?.page as string | null | undefined) ?? null,
    /** `page`: where it is being changed; null: nowhere any more. False: it does not wait. */
    setChanging(chatId: string, id: string, page: string | null): boolean {
      return write(chatId, () =>
        sql(`
          UPDATE outbox SET message = CASE WHEN ?1 IS NULL THEN json_remove(message, '$.changing') ELSE json_set(message, '$.changing', ?1) END WHERE chat_id = ?2 AND id = ?3 AND ${isWaiting}
        `).run(page, chatId, id).changes === 1n);
    },
    /** When the next one's own time comes. */
    nextLater: (): number | null => sql('SELECT min(not_before) AS at FROM outbox WHERE not_before > 0').get()!.at as number | null,
    /** The chats of those whose time has come. */
    ripen(at: number): string[] {
      return inOne(() => {
        const ripe = sql(`UPDATE outbox SET not_before = 0 WHERE not_before > 0 AND not_before <= ? RETURNING chat_id`).all(at).map((row) => row.chat_id as string);
        if (ripe.length > 0) tell({ chats: ripe });
        return ripe;
      });
    },
    /** False: it is on its way, or there is none. */
    setLater(chatId: string, id: string, later: Outgoing['later'] | null): boolean {
      return write(chatId, () =>
        sql(`
          UPDATE outbox SET not_before = ?1 ->> '$.at', message = CASE WHEN ?1 IS NULL THEN json_remove(message, '$.later') ELSE json_set(message, '$.later', json(?1)) END
          WHERE chat_id = ?2 AND id = ?3 AND ${isWaiting}
        `).run(later ? JSON.stringify(later) : null, chatId, id).changes === 1n);
    },
    /** Puts it into the one before it, which keeps its place and its time. False: one of the two does not wait. */
    join(chatId: string, id: string, joined: (first: Outgoing, second: Outgoing) => Outgoing): boolean {
      return write(chatId, () => {
        const all = sql(`SELECT id, message FROM outbox WHERE chat_id = ? AND ${isWaiting} ORDER BY place`).all(chatId);
        const at = all.findIndex((row) => row.id === id);
        // Asked for a second time, after the line broke: it is done.
        if (at < 1) return at < 0 && sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id = ? AND state = 'back'`).get(chatId, id) !== undefined;
        const [first, second] = messages([all[at - 1]!, all[at]!]);
        // As new as the newer of the two.
        sql('UPDATE outbox SET message = ?1, at = max(at, (SELECT at FROM outbox WHERE chat_id = ?2 AND id = ?4)) WHERE chat_id = ?2 AND id = ?3').run(JSON.stringify(joined(first!, second!)), chatId, first!.id, id);
        sql(`UPDATE outbox SET state = 'back' WHERE chat_id = ? AND id = ?`).run(chatId, id);
        return true;
      });
    },
    /** A new one right after this one, and as old. False: it does not wait. */
    split(chatId: string, id: string, [first, second]: [string, string], newOne: string): boolean {
      return write(chatId, () => {
        const row = sql(`SELECT place, message, not_before, at FROM outbox WHERE chat_id = ? AND id = ? AND ${isWaiting}`).get(chatId, id);
        if (!row) return false;
        sql(`UPDATE outbox SET message = json_remove(json_set(message, '$.text', ?), '$.changing') WHERE chat_id = ? AND id = ?`).run(first, chatId, id);
        sql('UPDATE outbox SET place = place + 1 WHERE chat_id = ? AND place > ?').run(chatId, row.place!);
        const { later, from } = messages([row])[0]!;
        insert(chatId, newOne, 'send', { id: newOne, text: second, files: [], ...(from && { from }), ...(later && { later }) }, 'waiting', row.at as number);
        sql('UPDATE outbox SET place = ?, not_before = ? WHERE chat_id = ? AND id = ?').run((row.place as number) + 1, row.not_before!, chatId, newOne);
        return true;
      });
    },
    /** A message that waits goes to the runner now, in the turn that runs if `how` is `steer`. False: it does not wait. */
    give(chatId: string, id: string, how: 'send' | 'steer' = 'send'): boolean {
      return write(chatId, () =>
        sql(`
          UPDATE outbox SET state = 'going', how = ?, not_before = NULL, message = json_remove(message, '$.later', '$.changing'), given_seq = (SELECT seq FROM chats WHERE id = chat_id) WHERE chat_id = ? AND id = ? AND ${isWaiting}
        `).run(how, chatId, id).changes === 1n);
    },
    /** Puts what `fill` makes of a message that waits in its place, which is as old. */
    fill(chatId: string, id: string, fill: (message: Outgoing) => Outgoing): void {
      write(chatId, () => {
        const [message] = messages(sql(`SELECT message FROM outbox WHERE chat_id = ? AND id = ? AND ${isWaiting}`).all(chatId, id));
        const filled = message && fill(message);
        return filled !== message && sql('UPDATE outbox SET message = ? WHERE chat_id = ? AND id = ?').run(JSON.stringify(filled), chatId, id).changes === 1n;
      });
    },
    /** When a person wrote this message; null: it is of the app or of a schedule, or there is none. */
    writtenAt: (chatId: string, id: string): number | null =>
      (sql(`SELECT at FROM outbox WHERE chat_id = ? AND id = ? AND ${isMessage} AND message ->> '$.from' = 'person'`).get(chatId, id)?.at as number | undefined) ?? null,
    /** All that a runner has not confirmed, oldest first: after a restart it goes once more, under the same key. */
    toTell(chatId: string): Telling[] {
      return sql(`SELECT * FROM outbox WHERE chat_id = ? AND state = 'going' ORDER BY place`).all(chatId).map(toTelling);
    },
    /** What an answer of a runner is about; null: it has come back since, or is gone. */
    ofKey(chatId: string, key: string): Telling | null {
      const at = key.lastIndexOf('#');
      const row = sql(`SELECT * FROM outbox WHERE chat_id = ? AND id = ? AND tries = ? AND state = 'going'`).get(chatId, key.slice(0, at), Number(key.slice(at + 1)));
      return row ? toTelling(row) : null;
    },
    /** Something was given and its turn has not begun: the next one would only wait in the agent, out of the person's reach. */
    awaitsTurn: (chatId: string): boolean =>
      sql(`
        SELECT 1 FROM outbox
        WHERE chat_id = ? AND ${beforeItsTurn} LIMIT 1
      `).get(chatId) !== undefined,
    /**
     * The agent has messages it did not say it read. If a turn that could have read one was cut off, or a Stop was carried out and no turn is
     * left to read it, it comes back.
     */
    sortOut(chatId: string): void {
      const cut = sql(`
        SELECT id FROM outbox WHERE chat_id = ? AND state = 'given' AND (
          ${hasTurn(`items.last_seq > outbox.given_seq AND ${how} IN ('stopped', 'failed', 'lost')`)}
          OR (recalled = 1 AND (SELECT turn_id FROM chats WHERE id = chat_id) IS NULL AND NOT EXISTS (
            SELECT 1 FROM outbox AS stop WHERE stop.chat_id = outbox.chat_id AND stop.how = 'stop' AND stop.state = 'going'
          ))
        )
      `).all(chatId);
      if (cut.length > 0) giveBack(chatId, cut.map((row) => row.id as string));
    },
    mark(chatId: string, id: string, state: OutboxState): boolean {
      return write(chatId, () => sql('UPDATE outbox SET state = ?1 WHERE chat_id = ?2 AND id = ?3 AND state <> ?1').run(state, chatId, id).changes === 1n);
    },
    giveBack,
    /** A stop that waited for the end of an act is to be told now. */
    stopNow(chatId: string): boolean {
      return write(chatId, () => sql(`UPDATE outbox SET state = 'going' WHERE chat_id = ? AND how = 'stop' AND state = 'waiting'`).run(chatId).changes > 0n);
    },
    /** The turn it was for is over. */
    forgetStop(chatId: string): void {
      sql(`DELETE FROM outbox WHERE chat_id = ? AND how = 'stop' AND state = 'waiting'`).run(chatId);
    },
    /** The agent has messages of which nothing shows that it read them. */
    hasGiven: (chatId: string): boolean => sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND state = 'given' LIMIT 1`).get(chatId) !== undefined,
    /** Orders that mean nothing without the runner they were for. To fold the context a new one is begun, so that one stays unless `all` go. */
    dropOrders(chatId: string, all = false): void {
      sql(`DELETE FROM outbox WHERE chat_id = ? AND NOT ${isMessage} AND (how <> 'fold' OR ?)`).run(chatId, Number(all));
    },
    /** Takes the order to fold back, if no runner has carried it out. */
    dropFold: (chatId: string): boolean => sql(`DELETE FROM outbox WHERE chat_id = ? AND how = 'fold'`).run(chatId).changes > 0n,
    /** For another runner: the last one never heard it. */
    tellAnew(chatId: string, id: string): void {
      sql('UPDATE outbox SET tries = tries + 1 WHERE chat_id = ? AND id = ?').run(chatId, id);
    },
    /** `to` counts from the top of the queue as a person sees it; before what is on its way there is no place. */
    move(chatId: string, id: string, to: number): boolean {
      return write(chatId, () => {
        const { ahead } = sql(`SELECT count(*) AS ahead FROM outbox WHERE chat_id = ? AND ${isUnderWay}`).get(chatId) as { ahead: number };
        const waiting = sql(`SELECT id, place FROM outbox WHERE chat_id = ? AND ${isWaiting} ORDER BY place`).all(chatId);
        const ids = waiting.map((row) => row.id as string);
        const from = ids.indexOf(id);
        if (from < 0) return false;
        ids.splice(from, 1);
        ids.splice(Math.max(0, to - ahead), 0, id);
        for (const [index, moved] of ids.entries()) {
          sql('UPDATE outbox SET place = ? WHERE chat_id = ? AND id = ?').run(waiting[index]!.place!, chatId, moved);
        }
        return true;
      });
    },
    /** Whoever was changing it is done; told twice, its words are no newer. False: it is on its way, or there is none. */
    change(chatId: string, id: string, text: string, at: number): boolean {
      return write(chatId, () =>
        sql(`
          UPDATE outbox SET message = json_remove(json_set(message, '$.text', ?1), '$.changing'), at = iif(message ->> '$.text' = ?1, at, ?2) WHERE chat_id = ?3 AND id = ?4 AND ${isWaiting}
        `).run(text, at, chatId, id).changes === 1n);
    },
    /** False: it is on its way, or there is none. It stays known, so that who asks twice hears yes twice. */
    takeBack(chatId: string, id: string): boolean {
      write(chatId, () => sql(`UPDATE outbox SET state = 'back' WHERE chat_id = ? AND id = ? AND ${isWaiting}`).run(chatId, id).changes === 1n);
      return sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id = ? AND state = 'back'`).get(chatId, id) !== undefined;
    },
    /** The runner has this message, or is about to get it, and nothing shows that it was read. */
    isAway: (chatId: string, id: string): boolean =>
      sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id = ? AND ${isUnderWay}`).get(chatId, id) !== undefined,
    /** It went into the turn that runs, and did not begin it. */
    isSteered: (chatId: string, id: string): boolean => sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id = ? AND how = 'steer'`).get(chatId, id) !== undefined,
    /** A command that is carried out or makes no sense any more. */
    remove(chatId: string, id: string): void {
      sql(`DELETE FROM outbox WHERE chat_id = ? AND id = ? AND NOT ${isMessage}`).run(chatId, id);
    },
    /** Stop holds the queue (`person`), or trouble and a pause do (true), which takes nothing from a Stop; the next message or "go on" frees it. */
    hold(chatId: string, held: boolean | 'person'): boolean {
      const as = held === 'person' ? 2 : Number(held);
      return write(chatId, () => sql('UPDATE chats SET queue_held = ?1 WHERE id = ?2 AND (queue_held < ?1 OR ?1 = 0 AND queue_held > 0)').run(as, chatId).changes === 1n);
    },
    /** The person has pressed Stop and nothing has gone on since. */
    isStopped,
    /** And messages of theirs wait that would go if somebody let them. */
    isHeldByPerson: (chatId: string): boolean => isStopped(chatId) && sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND ${isWaiting} AND not_before IS NULL AND message ->> '$.from' IS NOT 'app' LIMIT 1`).get(chatId) !== undefined,
  };
}
