import type { Act, AgentEvent, Answer, Ask, BackgroundItem, Doing, FileChange, NumberedEvent } from '../../protocol/events.ts';
import { machineOf } from '../../protocol/machines.ts';
import type { Cursor, Item, ItemKind, ItemOf } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { movedOn, type Pause } from '../../protocol/worked.ts';
import { runsTests } from '../chats/tests-over.ts';
import type { Turn } from '../goals/budget.ts';
import { chatTable, suggested, type Chat } from './chats.ts';
import { cursorOf, settleWords, toItem } from './items.ts';
import { withOneName } from './one-name.ts';
import type { Base } from './open.ts';

/** Text that came to the end of a row whose text was `at` characters long. */
export interface Grown {
  itemId: string;
  at: number;
  add: string;
}

/** What folding changed. `items`: rows that are new or changed otherwise than by growing, as they are now. */
export interface Folded {
  items: Item[];
  grown: Grown[];
  /** The fields of the chat that changed; `cursor` whenever a row did. */
  chat: Partial<Pick<Chat, 'agentSession' | 'model' | 'limits' | 'nativeGoal' | 'goesOnAt'> & Omit<ChatLine, 'goesOnAt'>>;
  /** The events that make no row: `limits`, `identity`, `options`, `background`, `native-goal`. */
  native: AgentEvent[];
}

/** A question that has its answer before a person sees it (`permissions/judge.ts`). */
export interface Decided {
  answer: Answer;
  isPassed: boolean;
}
const ourselves = 'CinderTrack';
/** Until when a question was waited for: one that lets the agent begin by itself no longer than that. */
export const waitedTo = `min(answered_at, coalesce(ask ->> '$.beginsAt', answered_at))`;

interface Held {
  item: Item;
  /** How long its text was in the file, null for a new row. */
  was: number | null;
  /** It has to be sent whole. */
  whole: boolean;
  touched: boolean;
}

type Work = ReturnType<typeof workOn>;

/** One chat within one transaction: its rows are read when they are needed and written once, by `finish`. */
export function workOn(base: Base, chatId: string) {
  const { sql, tell } = base;
  const chats = chatTable(base);
  const chatRow = sql('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chatRow) throw new Error(`There is no chat ${chatId}`);
  const chat = chats.read(chatRow);
  const before = { seq: chat.seq, runnerSeq: chat.runnerSeq };
  const changed: Partial<Chat> = {};
  const native: AgentEvent[] = [];
  const held = new Map<string, Held>();
  /** Its words go into the search. */
  let settle = false;
  let eventFrom = chat.seq;

  /** Turns, acts and questions that are not over, in the order they began. The `+` keeps SQLite with the index of the open ones: that of the order holds the whole chat. */
  const open = new Map<string, ItemKind>();
  for (const row of sql(`SELECT item_id, kind FROM items WHERE chat_id = ? AND epoch = ? AND open = 1 AND kind IN ('turn', 'act', 'ask') ORDER BY +first_seq`).all(chatId, chat.epoch)) {
    open.set(row.item_id as string, row.kind as ItemKind);
  }

  function set(part: Partial<Chat>): void {
    Object.assign(chat, part);
    Object.assign(changed, part);
  }

  function find(itemId: string): Held | undefined {
    const known = held.get(itemId);
    if (known) return known;
    const row = sql('SELECT * FROM items WHERE chat_id = ? AND epoch = ? AND item_id = ?').get(chatId, chat.epoch, itemId);
    if (!row) return undefined;
    const item = toItem(row);
    const found = { item, was: 'text' in item.body ? item.body.text.length : 0, whole: false, touched: false };
    held.set(itemId, found);
    return found;
  }

  /** An id that already stands for a row of another kind gets that of its own kind before it: two things never become one row. */
  function idFor(itemId: string, kind: ItemKind): string {
    const other = find(itemId);
    return other && other.item.kind !== kind ? `${kind}:${itemId}` : itemId;
  }

  /** One event moves a row once, however many of its fields it changes. */
  function nextEvent(): void {
    eventFrom = chat.seq;
  }

  function touch(it: Held): void {
    it.touched = true;
    // Words of a turn wait for its end; those that come between turns have nothing to wait for.
    if (it.item.kind === 'words' && !chat.turnId) settle = true;
    if (it.item.lastSeq <= eventFrom) it.item.lastSeq = ++chat.seq;
  }

  /** The row of this id, made with `first` if there is none. The caller changes the body. */
  function hold<K extends ItemKind>(itemId: string, kind: K, at: number, parent: string | null, first: () => ItemOf<K>['body']): Held & { item: ItemOf<K> } {
    const id = idFor(itemId, kind);
    let it = find(id);
    if (!it) {
      const seq = ++chat.seq;
      const turnId = kind === 'turn' ? id : chat.turnId;
      it = { item: { itemId: id, firstSeq: seq, lastSeq: seq, at, turnId, parent, kind, body: first() } as Item, was: null, whole: true, touched: true };
      held.set(id, it);
    }
    return it as Held & { item: ItemOf<K> };
  }

  function change<K extends ItemKind>(it: Held & { item: ItemOf<K> }, body: ItemOf<K>['body'], isOpen: boolean): void {
    it.item.body = body;
    it.whole = true;
    touch(it);
    if (isOpen) open.set(it.item.itemId, it.item.kind);
    else open.delete(it.item.itemId);
  }

  /** An act of a helper that works in the background is there too. */
  function inBackground(itemId: string): boolean {
    let id: string | null = itemId;
    for (let depth = 0; id && depth < 10; depth++) {
      if (chat.background.some((item) => item.itemId === id)) return true;
      id = find(id)?.item.parent ?? null;
    }
    return false;
  }

  /**
   * With the helpers that work for one of these and that no agent lists, because the one that called them waits for them. Their acts tell of them.
   * They end with their act, or with the one they work for.
   */
  function withNested(items: BackgroundItem[]): BackgroundItem[] {
    const listed = items.filter(({ id }) => !id.startsWith(nested));
    const isListed = (itemId: string) => listed.some((one) => one.itemId === itemId);
    const openHelper = (itemId: string) => {
      const row = open.get(itemId) === 'act' ? find(itemId)?.item : undefined;
      return row?.kind === 'act' && row.body.act.kind === 'helper' ? { row, act: row.body.act } : undefined;
    };
    const added = [...open.keys()].flatMap((itemId): BackgroundItem[] => {
      const helper = openHelper(itemId);
      if (!helper || isListed(itemId)) return [];
      let within: string | undefined;
      let up = helper.row.parent;
      for (let depth = 0; up && depth < 10; depth++) {
        if (isListed(up)) return [{ id: `${nested}${itemId}`, kind: 'helper', title: helper.act.title, since: helper.row.at, canStop: false, itemId, within: within ?? up }];
        if (openHelper(up)) within ??= up;
        up = find(up)?.item.parent ?? null;
      }
      return [];
    });
    return [...listed, ...added].map((item) => ({ ...item, ...runsOn(item), ...pickDoing(chat.background.find(({ id, itemId }) => id === item.id || (itemId !== undefined && itemId === item.itemId))) }));
  }

  function runsOn({ itemId, kind, title }: BackgroundItem): Pick<BackgroundItem, 'model' | 'effort' | 'command' | 'runsTests'> {
    const row = itemId === undefined ? undefined : find(itemId)?.item;
    const command = row?.kind === 'act' && row.body.act.kind === 'run' ? row.body.act.command : kind === 'command' ? title : undefined;
    // Every page gets it with the lists, so only as much as a line shows.
    if (command !== undefined) return { ...(command !== title && { command: command.slice(0, 200) }), ...(runsTests(command) && { runsTests: true }) };
    if (row?.kind !== 'act' || row.body.act.kind !== 'helper') return {};
    const { model, effort } = row.body.act;
    return { ...(model && { model }), ...(effort && { effort }) };
  }

  /** Ends the turn that runs, if one does, and what in it would go on running for ever. */
  function endTurn(how: 'done' | 'stopped' | 'failed' | 'lost', at: number, error?: { code: string; text: string }): void {
    for (const itemId of [...open.keys()]) {
      const it = find(itemId)!;
      if (it.item.kind === 'act' && !inBackground(itemId)) {
        change(it as Held & { item: ItemOf<'act'> }, { ...it.item.body, state: 'lost', endedAt: at }, false);
      } else if (it.item.kind === 'turn') {
        change(it as Held & { item: ItemOf<'turn'> }, { ...it.item.body, how, endedAt: at, ...(error && { error }) }, false);
      }
    }
    foldingOver();
    if (!chat.turnId) return;
    set({ turnId: null, state: how === 'lost' && !chat.foldsEarly ? 'lost' : 'resting', doing: null, writing: false, ...(chat.foldsEarly ? { foldsEarly: false } : { unread: true, changedAt: at }) });
    settle = true;
    restate();
  }

  function foldingOver(): void {
    if (chat.doing?.kind === 'fold') set({ doing: null });
  }

  /** What the chat is, by what is open in it, and since when: since its oldest question, else since its turn began, moved on by what it paused. */
  function restate(): void {
    const asked = [...open].filter(([, kind]) => kind === 'ask').map(([itemId]) => find(itemId)!.item.at);
    const state = asked.length > 0 ? 'asking' : chat.turnId ? 'working' : chat.state === 'lost' ? 'lost' : 'resting';
    const since = asked.length > 0 ? Math.min(...asked) : chat.turnId ? worksSince(find(chat.turnId)!.item as ItemOf<'turn'>) : null;
    if (state !== chat.state || since !== chat.since) set({ state, since });
  }

  function worksSince({ at, body: { slept = [] } }: ItemOf<'turn'>): number {
    const waits = sql(`SELECT asked_at AS "from", ${waitedTo} AS "to" FROM asks WHERE chat_id = ? AND answered_at > ?`).all(chatId, at) as unknown as Pause[];
    return movedOn(at, [...waits, ...slept]);
  }

  /** The first answer counts: a question that is closed stays as it is. */
  function closeAsk(askId: string, answer: Answer | null, by: string | null, at: number): void {
    const state = answer ? 'answered' : 'gone';
    sql(`UPDATE asks SET state = ?, answer = ?, answered_by = ?, answered_at = ? WHERE chat_id = ? AND ask_id = ? AND state = 'open'`).run(
      state, answer && JSON.stringify(answer), by, at, chatId, askId,
    );
    const it = find(askRow(askId));
    if (it?.item.kind !== 'ask' || it.item.body.state !== 'open') return;
    change(it as Held & { item: ItemOf<'ask'> }, { ...it.item.body, answer, by, state, answeredAt: at }, false);
    restate();
  }

  function ask(askId: string, asked: Ask, at: number, itemId?: string, decided?: Decided): void {
    // The same id again is a new question: what was told before does not come twice.
    sql(`
      INSERT OR REPLACE INTO asks (chat_id, ask_id, ask, state, asked_at) VALUES (?, ?, ?, 'open', ?)
    `).run(chatId, askId, JSON.stringify(asked), at);
    const parent = (itemId && find(itemId)?.item.parent) || null;
    const body = { askId, ...(itemId && { actId: itemId }), ask: asked, answer: null, state: 'open' as const, by: null };
    if (decided) {
      // Never open: nobody was asked, nothing rings, and the chat does not wait. The agent gets it as it gets any other answer.
      sql(`UPDATE asks SET state = 'answered', answer = ?, answered_by = ?, answered_at = ? WHERE chat_id = ? AND ask_id = ?`).run(JSON.stringify(decided.answer), ourselves, at, chatId, askId);
      const over = { ...body, answer: decided.answer, by: ourselves, state: 'answered' as const, answeredAt: at, ...(decided.isPassed && { passed: true }) };
      change(hold(askRow(askId), 'ask', at, parent, () => over), over, false);
      return;
    }
    change(hold(askRow(askId), 'ask', at, parent, () => body), body, true);
    set({ unread: true, changedAt: at });
    restate();
  }

  function reopenAsk(askId: string): void {
    const it = find(askRow(askId));
    if (it?.item.kind !== 'ask') return;
    const { answeredAt: _, ...body } = it.item.body;
    change(it as Held & { item: ItemOf<'ask'> }, { ...body, answer: null, by: null, state: 'open' }, true);
    restate();
  }

  function undoAsk(askId: string, at: number): void {
    sql('UPDATE asks SET undone_at = ? WHERE chat_id = ? AND ask_id = ?').run(at, chatId, askId);
    const it = find(askRow(askId));
    if (it?.item.kind === 'ask') change(it as Held & { item: ItemOf<'ask'> }, { ...it.item.body, undone: true }, false);
  }

  function finish(): Folded {
    const touched = [...held.values()].filter((it) => it.touched).sort((a, b) => a.item.firstSeq - b.item.firstSeq);
    for (const { item } of touched) {
      sql(`
        INSERT INTO items (chat_id, epoch, item_id, first_seq, last_seq, at, turn_id, parent, kind, body, open)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (chat_id, epoch, item_id) DO UPDATE SET last_seq = excluded.last_seq, body = excluded.body, open = excluded.open
      `).run(
        chatId, chat.epoch, item.itemId, item.firstSeq, item.lastSeq, item.at, item.turnId, item.parent, item.kind,
        JSON.stringify(item.body), Number(item.kind === 'words' || open.has(item.itemId)),
      );
    }
    if (settle) settleWords(base, chatId, chat.epoch);

    const { turnId, ...shown } = changed;
    const seen = Object.keys(shown).length > 0;
    if (seen || touched.length > 0 || chat.runnerSeq !== before.runnerSeq) {
      chats.change(chatId, { ...changed, seq: chat.seq, runnerSeq: chat.runnerSeq });
    }
    const items = touched.filter((it) => it.whole).map((it) => it.item);
    const grown = touched.flatMap(({ item, whole, was }) =>
      !whole && was !== null && 'text' in item.body ? [{ itemId: item.itemId, at: was, add: item.body.text.slice(was) }] : [],
    );
    if (seen) tell({ chats: [chatId] });
    if (touched.length > 0) tell({ rows: [{ chatId, epoch: chat.epoch, itemIds: items.map((item) => item.itemId), grown }] });
    return { items, grown, chat: chat.seq === before.seq ? shown : { ...shown, cursor: { epoch: chat.epoch, seq: chat.seq } }, native };
  }

  return { chat, native, nextEvent, set, find, idFor, touch, hold, change, withNested, endTurn, foldingOver, restate, ask, closeAsk, reopenAsk, undoAsk, finish };
}

/** What lies on another computer has the names it has there: none of its links can be followed on this one. */
const oneName = ({ projectId, folder }: Chat, act: Act): Act => (machineOf(projectId) === null ? withOneName(act, folder) : act);

/** A question may carry the id of the act it is about, so its row gets one that no act has. */
const askRow = (askId: string) => `ask:${askId}`;

export function foldingOf(base: Base) {
  const { sql, inOne } = base;

  /** Ends all that is open in a chat whose runner is not there any more. */
  function endAll(chatId: string, how: 'stopped' | 'lost', at: number): Folded {
    const work = workOn(base, chatId);
    if (work.chat.background.length > 0) work.set({ background: [] });
    // A question of the core itself does not hang on a runner.
    const its = how === 'lost' ? `AND ask_id NOT LIKE 'app:%'` : '';
    for (const { ask_id: askId } of sql(`SELECT ask_id FROM asks WHERE chat_id = ? AND delivered = 0 ${its}`).all(chatId)) {
      work.closeAsk(askId as string, null, null, at);
    }
    // After the questions: the chat says `lost` only when nothing is asked any more.
    work.endTurn(how, at);
    sql(`UPDATE asks SET delivered = 1 WHERE chat_id = ? AND delivered = 0 ${its}`).run(chatId);
    return work.finish();
  }

  /** The seq before which the rows stay when a chat goes back to before this one. */
  function placeOf(chatId: string, epoch: number, itemId: string): number {
    const place = 'SELECT item_id, first_seq, turn_id FROM items WHERE chat_id = ? AND epoch = ?';
    const target = sql(`${place} AND item_id = ?`).get(chatId, epoch, itemId);
    if (!target) throw new Error(`Chat ${chatId} has no row ${itemId}`);
    const previous = sql(`${place} AND first_seq < ? ORDER BY first_seq DESC LIMIT 1`).get(chatId, epoch, target.first_seq!);
    return (previous && previous.item_id === target.turn_id ? previous : target).first_seq as number;
  }

  return {
    /** Before the first event of a runner: each run numbers its file from 1. The same run again changes nothing. */
    beginRun(chatId: string, runId: string): void {
      inOne(() => sql('UPDATE chats SET run_id = ?, runner_seq = 0, run_over = 0, run_stale = 0 WHERE id = ? AND run_id IS NOT ?').run(runId, chatId, runId));
    },
    /** The runner is gone and its file is in the rows to the last event. Its id stays, so that nobody takes its folder for a new one. */
    endRun(chatId: string): void {
      inOne(() => {
        sql('UPDATE chats SET run_over = 1, run_stale = 0 WHERE id = ?').run(chatId);
        base.tell({ chats: [chatId] });
      });
    },
    /** A word of the core itself, between those of the runner. */
    say(chatId: string, said: { itemId: string; level: 'info' | 'warning'; text: string; more?: string }, at: number): Folded {
      return inOne(() => {
        const work = workOn(base, chatId);
        foldOne(base, work, { type: 'said', ...said }, at);
        return work.finish();
      });
    },
    /** A line of the core itself, about what became of the context. */
    mark(chatId: string, folded: { itemId: string; reason: ItemOf<'folded'>['body']['reason'] }, at: number): Folded {
      return inOne(() => {
        const work = workOn(base, chatId);
        foldOne(base, work, { type: 'folded', ...folded }, at);
        return work.finish();
      });
    },
    /** Events at or below the `runnerSeq` of the chat, or meant for an epoch that is over, are left out. */
    foldEvents(chatId: string, epoch: number, events: NumberedEvent[], decided?: ReadonlyMap<string, Decided>): Folded {
      return inOne(() => {
        const work = workOn(base, chatId);
        if (epoch === work.chat.epoch) {
          for (const { seq, at, event } of events) {
            if (seq <= work.chat.runnerSeq) continue;
            // Nothing of it is kept, and nobody has to be told that it was read.
            if (event.type === 'writing') {
              work.chat.runnerSeq = seq;
              continue;
            }
            work.nextEvent();
            foldOne(base, work, event, at, decided);
            work.chat.runnerSeq = seq;
          }
        }
        return work.finish();
      });
    },
    /** The runner went away without an end: its turn and its acts are lost, its questions gone. */
    runGone(chatId: string, at: number): Folded {
      return inOne(() => endAll(chatId, 'lost', at));
    },
    /** What a turn that is over came to, by file. */
    counted(chatId: string, turnId: string, came: Pick<ItemOf<'turn'>['body'], 'counts' | 'others'>): void {
      inOne(() => {
        const work = workOn(base, chatId);
        const turn = work.find(turnId);
        if (turn?.item.kind !== 'turn') return;
        work.change(turn as Held & { item: ItemOf<'turn'> }, { ...turn.item.body, ...came }, turn.item.body.endedAt === null);
        work.finish();
      });
    },
    /** When commands and tools ran in this turn that say nothing of files, also those of its helpers. */
    commandsOf(chatId: string, turnId: string): { from: number; to: number }[] {
      const { epoch } = cursorOf(base, chatId);
      return sql(`
        SELECT at AS "from", coalesce(body ->> '$.endedAt', at) AS "to" FROM items
        WHERE chat_id = ? AND epoch = ? AND kind = 'act' AND turn_id = ? AND body ->> '$.act.kind' IN ('run', 'other') AND body ->> '$.state' <> 'refused'
      `).all(chatId, epoch, turnId).map((row) => ({ from: Number(row.from), to: Number(row.to) }));
    },
    /** The computer slept: every turn that began before and was not over then knows it. */
    slept(from: number, to: number): void {
      inOne(() => {
        const its = sql(`
          SELECT chat_id, item_id FROM items JOIN chats ON chats.id = items.chat_id AND chats.epoch = items.epoch
          WHERE kind = 'turn' AND items.at < ?2 AND (body ->> '$.endedAt' IS NULL OR body ->> '$.endedAt' > ?1)
        `).all(from, to);
        for (const { chat_id: chatId, item_id: itemId } of its) {
          const work = workOn(base, chatId as string);
          const turn = work.find(itemId as string) as Held & { item: ItemOf<'turn'> };
          const { body } = turn.item;
          work.change(turn, { ...body, slept: [...(body.slept ?? []), { from, to }] }, body.endedAt === null);
          work.restate();
          work.finish();
        }
      });
    },
    /** When nobody worked in this chat: a person was waited for, or the computer slept. */
    pauses(chatId: string): Pause[] {
      return sql(`
        SELECT asked_at AS "from", ${waitedTo} AS "to" FROM asks WHERE chat_id = ?1
        UNION ALL SELECT value ->> '$.from', value ->> '$.to' FROM items, json_each(body, '$.slept') WHERE chat_id = ?1 AND kind = 'turn'
      `).all(chatId).map((row) => ({ ...row })) as unknown as Pause[];
    },
    /**
     * Back to before this row. The rows that stay move to a new epoch; those that were taken back stay in the old one, for what they cost. A turn
     * that began with this row goes with it.
     * The runner has to be closed before: what is still open ends as stopped.
     */
    rewind(chatId: string, itemId: string): Cursor {
      return inOne(() => {
        endAll(chatId, 'stopped', Date.now());
        const { epoch, seq } = cursorOf(base, chatId);
        sql('UPDATE items SET epoch = epoch + 1 WHERE chat_id = ? AND epoch = ? AND first_seq < ?').run(chatId, epoch, placeOf(chatId, epoch, itemId));
        // The search knows only rows a person can open.
        sql(`DELETE FROM texts WHERE rowid IN (SELECT id FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'words')`).run(chatId, epoch);
        settleWords(base, chatId, epoch + 1);
        // An agent that still has its own goal after this tells it again when it opens.
        sql(`UPDATE chats SET epoch = ?, state = 'resting', native_goal = NULL WHERE id = ?`).run(epoch + 1, chatId);
        base.tell({ chats: [chatId], rows: [{ chatId, epoch: epoch + 1, itemIds: [], grown: [] }] });
        return { epoch: epoch + 1, seq };
      });
    },
    /**
     * Takes back a `rewind` after which nothing was said: `from` is the epoch that keeps what it took out, `seq` what it gave back. All of it moves to
     * a new epoch, so that every page reads it anew; what we noted in between goes. The runner has to be closed before.
     */
    bringBack(chatId: string, from: number, seq: number): number {
      return inOne(() => {
        const { epoch } = cursorOf(base, chatId);
        sql(`DELETE FROM texts WHERE rowid IN (SELECT id FROM items WHERE chat_id = ? AND epoch = ? AND first_seq > ? AND kind = 'words')`).run(chatId, epoch, seq);
        sql('UPDATE items SET epoch = ?1 + 1 WHERE chat_id = ?2 AND (epoch = ?3 OR (epoch = ?1 AND first_seq <= ?4))').run(epoch, chatId, from, seq);
        sql(`INSERT OR REPLACE INTO texts (rowid, text) SELECT id, searched(body ->> '$.text') FROM items WHERE chat_id = ? AND epoch = ? AND kind = 'words'`).run(chatId, epoch + 1);
        sql('UPDATE chats SET epoch = ? WHERE id = ?').run(epoch + 1, chatId);
        base.tell({ chats: [chatId], rows: [{ chatId, epoch: epoch + 1, itemIds: [], grown: [] }] });
        return epoch + 1;
      });
    },
    /** So many turns stand from this row on. */
    turnsFrom(chatId: string, itemId: string): number {
      const { epoch } = cursorOf(base, chatId);
      return Number(sql(`SELECT count(*) AS count FROM items WHERE chat_id = ? AND epoch = ? AND first_seq >= ? AND kind = 'turn'`).get(chatId, epoch, placeOf(chatId, epoch, itemId))!.count);
    },
    /** The last thing the agent said or did before this row, null when there is none; `isAnswered` false: the person wrote after it. */
    lastBefore(chatId: string, itemId: string): { itemId: string; isAnswered: boolean } | null {
      const { epoch } = cursorOf(base, chatId);
      const [last, ...earlier] = sql(`
        SELECT item_id, body ->> '$.who' AS who FROM items
        WHERE chat_id = ? AND epoch = ? AND first_seq < ? AND parent IS NULL AND kind IN ('words', 'thought', 'act') ORDER BY first_seq DESC LIMIT 50
      `).all(chatId, epoch, placeOf(chatId, epoch, itemId));
      // An agent knows its own words again, not those of a person: they have an id of ours.
      const its = [last, ...earlier].find((row) => row && row.who !== 'person');
      return its ? { itemId: its.item_id as string, isAnswered: its === last } : null;
    },
    /** True: this row was there and went when the chat was taken back. */
    wasTakenBack(chatId: string, itemId: string): boolean {
      const { epoch } = cursorOf(base, chatId);
      const in_ = (which: string) => sql(`SELECT 1 FROM items WHERE chat_id = ? AND epoch ${which} ? AND item_id = ? LIMIT 1`).get(chatId, epoch, itemId);
      return !in_('=') && in_('<') !== undefined;
    },
    /** Gives a chat that has no rows those of another, all or up to before this one. What goes on in them has stopped here. */
    copyRows(fromId: string, toId: string, itemId: string | null): void {
      inOne(() => {
        const { epoch, seq } = cursorOf(base, fromId);
        sql(`
          INSERT INTO items (chat_id, epoch, item_id, first_seq, last_seq, at, turn_id, parent, kind, body, open)
          SELECT ?, 0, item_id, first_seq, last_seq, at, turn_id, parent, kind, iif(kind = 'ask' AND body ->> '$.state' = 'open', json_set(body, '$.state', 'gone'), body), kind = 'words'
          FROM items WHERE chat_id = ? AND epoch = ? AND first_seq < ?
        `).run(toId, fromId, epoch, itemId === null ? seq + 1 : placeOf(fromId, epoch, itemId));
        // What the background of the other chat still does or asks is its own.
        for (const [kind, from, to] of [['act', 'running', 'lost'], ['ask', 'open', 'gone']] as const) {
          sql(`UPDATE items SET body = json_set(body, '$.state', ?) WHERE chat_id = ? AND kind = ? AND body ->> '$.state' = ?`).run(to, toId, kind, from);
        }
        sql(`UPDATE items SET body = json_set(body, '$.how', 'stopped', '$.endedAt', (SELECT created_at FROM chats WHERE id = ?1)) WHERE chat_id = ?1 AND kind = 'turn' AND body ->> '$.how' = 'running'`).run(toId);
        settleWords(base, toId, 0);
        sql('UPDATE chats SET seq = ? WHERE id = ?').run(seq, toId);
        base.tell({ chats: [toId] });
      });
    },
    /** Gives a chat that has no rows these, in their order. None of them may be going on. */
    putRows(chatId: string, items: Item[]): void {
      inOne(() => {
        const put = sql('INSERT INTO items (chat_id, epoch, item_id, first_seq, last_seq, at, turn_id, parent, kind, body, open) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        items.forEach(({ itemId, at, turnId, parent, kind, body }, index) => put.run(chatId, itemId, index + 1, index + 1, at, turnId, parent, kind, JSON.stringify(body), Number(kind === 'words')));
        settleWords(base, chatId, 0);
        sql('UPDATE chats SET seq = ? WHERE id = ?').run(items.length, chatId);
        base.tell({ chats: [chatId] });
      });
    },
    /**
     * The turns of all chats, or of these, that ran after this moment, also those that were taken back: they were paid for. Rows a chat got from another
     * began before it did. shortcut: all turns have the model the chat has now; a turn needs its own once models weigh differently.
     */
    turns(since: number, chatIds?: string[]): Turn[] {
      const endedAt = `json_extract(body, '$.endedAt')`;
      return sql(`
        SELECT items.chat_id, adapter, coalesce(model, options ->> '$.model') AS model, items.at, body, max(items.epoch)
        FROM items JOIN chats ON chats.id = items.chat_id
        WHERE kind = 'turn' AND (${endedAt} > ? OR ${endedAt} IS NULL) AND items.at >= chats.created_at
          ${chatIds ? 'AND items.chat_id IN (SELECT value FROM json_each(?))' : ''}
        GROUP BY items.chat_id, item_id ORDER BY items.at
      `).all(since, ...(chatIds ? [JSON.stringify(chatIds)] : [])).map((row) => {
        const { endedAt: to, used, byKey } = JSON.parse(row.body as string) as ItemOf<'turn'>['body'];
        return { chatId: row.chat_id as string, adapter: row.adapter as string, model: row.model as string | null, from: row.at as number, to, used, ...(byKey && { byKey }) };
      });
    },
  };
}

function foldOne({ sql, tell }: Base, work: Work, event: AgentEvent, at: number, decided?: ReadonlyMap<string, Decided>): void {
  const { chat, native, set, find, idFor, touch, hold, change } = work;
  switch (event.type) {
    case 'turn-began': {
      if (chat.turnId) work.endTurn('lost', at);
      sql('DELETE FROM settings WHERE scope = ? AND name = ?').run(chat.id, suggested);
      const used = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
      // The order may have come to nothing, and this is a turn like others.
      if (event.woken && chat.foldsEarly) set({ foldsEarly: false });
      const body = { woken: event.woken ?? false, endedAt: null, how: 'running' as const, used, ...(chat.options.effort && { effort: chat.options.effort }), ...(chat.foldsEarly && { folds: true as const }) };
      const turn = hold(event.turnId, 'turn', at, null, () => body);
      change(turn, body, true);
      set({ turnId: turn.item.itemId, ...(!chat.foldsEarly && { changedAt: at }) });
      work.restate();
      break;
    }
    case 'turn-over':
      if (idFor(event.turnId, 'turn') === chat.turnId) work.endTurn(event.how, at, event.error);
      break;
    case 'words': {
      const isApps = () => sql(`SELECT 1 FROM outbox WHERE chat_id = ? AND id = ? AND message ->> '$.from' = 'app'`).get(chat.id, event.itemId) !== undefined;
      const first = () => ({ who: event.who, text: '', files: [], ...(event.who === 'person' && { messageId: event.itemId, ...(isApps() && { from: 'app' as const }) }) });
      const words = hold(event.itemId, 'words', at, event.parent ?? null, first);
      if (event.files) {
        words.item.body.files = event.files;
        words.whole = true;
        touch(words);
      }
      grow(words, event);
      if (event.who === 'person' && chat.foldsEarly) {
        set({ foldsEarly: false, changedAt: at });
        const turn = chat.turnId && find(chat.turnId);
        if (turn && turn.item.kind === 'turn' && turn.item.body.folds) {
          const { folds: _, ...body } = turn.item.body;
          change(turn as Held & { item: ItemOf<'turn'> }, body, true);
        }
      }
      if (event.who === 'agent' && !event.parent && chat.turnId && !chat.writing && words.item.body.text.trim()) set({ writing: true });
      // It was read, wherever it stood: it must not go once more.
      if (event.who === 'person' && sql(`UPDATE outbox SET state = 'gone' WHERE chat_id = ? AND id = ? AND state <> 'gone'`).run(chat.id, event.itemId).changes > 0n) {
        // The queue is shown with the chat, which may have changed in nothing else.
        tell({ chats: [chat.id] });
      }
      break;
    }
    case 'thought':
      if (!event.parent && chat.writing) set({ writing: false });
      grow(hold(event.itemId, 'thought', at, event.parent ?? null, () => ({ text: '' })), event);
      break;
    case 'act': {
      const told = oneName(chat, event.act);
      const act = hold(event.itemId, 'act', at, event.parent ?? null, () => ({ act: told, state: 'running' as const, endedAt: null }));
      const old = act.item.body;
      const output = event.output ?? old.output;
      const running = event.state === 'running';
      const all = fuller(old.act, told);
      // Many agents call a command done when it ran to its end, whatever came of it.
      const ended = event.state === 'ok' && all.kind === 'run' && output?.exitCode ? 'failed' : event.state;
      const state: ItemOf<'act'>['body']['state'] = ended === 'failed' && event.stopped ? 'lost' : ended;
      const endedAt = running ? null : state === old.state ? old.endedAt : at;
      const body = { act: all, state, endedAt, ...(output && { output }) };
      change(act, body, running);
      const doing = describe(body.act);
      const isSame = (shown: Doing | null | undefined) => doing?.kind === shown?.kind && doing?.text === shown?.text;
      if (body.act.kind === 'helper' && chat.background.length > 0) set({ background: work.withNested(chat.background) });
      if (event.parent) {
        const its = chat.background.find(({ kind, itemId }) => kind === 'helper' && itemId === event.parent);
        if (its && doing && running !== isSame(its.doing)) set({ background: chat.background.map((one) => (one === its ? { ...one, doing: running ? doing : undefined } : one)) });
        break;
      }
      if (running && chat.writing) set({ writing: false });
      if (running !== isSame(chat.doing)) set({ doing: running ? doing : null });
      break;
    }
    case 'ask': {
      const { ask } = event;
      work.ask(event.askId, ask.kind === 'permission' ? { ...ask, act: oneName(chat, ask.act) } : ask, at, event.itemId, decided?.get(event.askId));
      break;
    }
    case 'ask-over':
      work.closeAsk(event.askId, event.answer, null, at);
      sql('UPDATE asks SET delivered = 1 WHERE chat_id = ? AND ask_id = ?').run(chat.id, event.askId);
      break;
    case 'used': {
      const turn = chat.turnId && find(chat.turnId);
      if (turn && turn.item.kind === 'turn') {
        const { used } = turn.item.body;
        const tokensIn = (one: typeof used) => one.input + one.cacheRead + one.cacheWritten + one.output;
        // A part of a price is no price: it stays only while it is told for all of them.
        if (tokensIn(event) > 0) used.price = event.price !== undefined && (used.price !== undefined || tokensIn(used) === 0) ? (used.price ?? 0) + event.price : undefined;
        for (const name of ['input', 'cacheRead', 'cacheWritten', 'output'] as const) used[name] += event[name];
        if (event.model && !event.aside) turn.item.body.model = event.model;
        if (event.byKey) turn.item.body.byKey = true;
        if (event.context) turn.item.body.context = event.context.used;
        turn.whole = true;
        touch(turn);
      }
      // Most answers only say how full it is: what it is made of was told before, and only the talk has grown since.
      if (event.context) set({ context: event.context.parts ? event.context : { ...chat.context, ...event.context } });
      if (event.cacheMs && event.cacheRead + event.cacheWritten > 0) set({ warmUntil: at + event.cacheMs });
      break;
    }
    case 'folding':
      if (!event.on) work.foldingOver();
      else if (chat.doing?.kind !== 'fold') set({ doing: { kind: 'fold', text: '', since: at } });
      break;
    case 'folded': {
      work.foldingOver();
      const row = hold(event.itemId, 'folded', at, null, () => ({ reason: chat.foldsEarly ? 'early' : event.reason }));
      if (event.summary && row.item.body.summary !== event.summary) change(row, { ...row.item.body, summary: event.summary }, false);
      if (chat.context) set({ context: event.blurs ? null : { used: chat.context.used, size: chat.context.size } });
      break;
    }
    case 'said': {
      const body = { level: event.level, text: event.text, ...(event.more && { more: event.more }) };
      const row = hold(event.itemId, 'said', at, null, () => body);
      // Said anew: what was on its way has come to its end.
      if (row.item.body !== body) change(row, body, false);
      break;
    }
    case 'background': {
      native.push(event);
      const before = chat.background;
      set({ background: work.withNested(event.items) });
      // Those that went with the one they worked for tell no end of their own. Left open, they would come back with it when it is called again.
      for (const { kind, within, itemId } of before) {
        const row = kind === 'helper' && within && itemId && !chat.background.some((one) => one.itemId === itemId) ? find(itemId) : undefined;
        if (row?.item.kind === 'act' && row.item.body.state === 'running') change(row as Held & { item: ItemOf<'act'> }, { ...row.item.body, state: 'lost', endedAt: at }, false);
      }
      break;
    }
    case 'limits':
      native.push(event);
      set({ limits: event.limits });
      break;
    case 'identity':
      native.push(event);
      set({ agentSession: event.agentSession, ...(event.model !== undefined && { model: event.model }) });
      if (chat.resumeFrom) set({ resumeFrom: null });
      break;
    case 'options': {
      native.push(event);
      const { type, ...options } = event;
      set({ options: { ...chat.options, ...options } });
      break;
    }
    case 'suggested':
      // The person was faster.
      if (chat.turnId) break;
      sql('INSERT OR REPLACE INTO settings (scope, name, value) VALUES (?, ?, ?)').run(chat.id, suggested, JSON.stringify(event.text));
      tell({ chats: [chat.id] });
      break;
    case 'native-goal': {
      native.push(event);
      const { type, ...goal } = event;
      set({ nativeGoal: goal });
      break;
    }
  }

  function grow(it: Held & { item: ItemOf<'words' | 'thought'> }, { add = '', full }: { add?: string; full?: string }): void {
    const { body } = it.item;
    const text = full ?? body.text + add;
    if (text === body.text) return;
    if (full !== undefined && !full.startsWith(body.text)) it.whole = true;
    body.text = text;
    touch(it);
  }
}

const isEmpty = (value: unknown) =>
  value === undefined || value === null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0);

/** `old` with all that `later` really says. */
function over<T extends object>(old: T, later: T): T {
  return { ...old, ...Object.fromEntries(Object.entries(later).filter(([, value]) => !isEmpty(value))) };
}

/** An act as both events know it: the end of one often says less than its beginning, and that must not wipe the rest. */
function fuller(old: Act, later: Act): Act {
  if (old.kind !== later.kind) return later.kind === 'other' ? old : later;
  if (old.kind !== 'change' || later.kind !== 'change') return over(old, later);
  const files = new Map<string, FileChange>(old.files.map((file) => [file.path, file]));
  for (const file of later.files) {
    const known = files.get(file.path);
    files.set(file.path, known ? over(known, file) : file);
  }
  return { kind: 'change', files: [...files.values()] };
}

/** Before the id of what the core adds to the background itself. */
const nested = 'nested:';

/** What the act is about, in the agent's own words. */
const pickDoing = (known: BackgroundItem | undefined) => known?.doing && { doing: known.doing };

function describe(act: Act): Doing | null {
  const text = cut(aboutOf(act));
  return text ? { kind: act.kind, text } : null;
}

function aboutOf(act: Act): string | undefined {
  switch (act.kind) {
    case 'run':
      return act.note ?? act.command;
    case 'read':
      return act.path;
    case 'change':
      return act.files[0]?.path;
    case 'search':
      return act.query;
    case 'fetch':
      return act.address;
    case 'helper':
      return act.title;
    case 'plan':
      return act.steps.find((step) => step.state === 'doing')?.text;
    case 'other':
      return act.name;
  }
}

const cut = (text = '') => text.slice(0, 200) || null;
