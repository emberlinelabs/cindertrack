import type { Cursor } from '../../protocol/items.ts';
import { newId } from '../../protocol/ids.ts';
import type { ListPart, ServerFrame, Spot, Stand } from '../../protocol/wire.ts';
import type { Change, Lists, Ports, Which } from './ports.ts';

/** At most this often a client is told what changed. */
const pause = 50;
/** More lines than this at once are not told one by one: every page begins its lists anew. */
const mostLines = 300;
const kinds = ['projects', 'chats', 'goals', 'surfaces'] as const;

type ListsFrame = Extract<ServerFrame, { type: 'lists' }>;

/** One client, as this file sees it. */
export interface Listener {
  send(frame: string): void;
}

/** Where a client stands that is not in step with the others who watch the same chat. */
interface Behind {
  cursor: Cursor | null;
  /** Rows it asked for whole, because growing text did not fit. */
  wants: Set<string>;
}

interface Watched {
  /** Up to here everybody in `inStep` has been told. */
  told: Cursor;
  inStep: Set<Listener>;
  behind: Map<Listener, Behind>;
  /** What changed since `told`: rows to be read again, and text that only grew. */
  changed: Set<string>;
  grown: Map<string, { at: number; add: string }>;
  /** Something changed, if only the epoch. */
  news: boolean;
}

export type Line = ReturnType<typeof createLine>;

/**
 * Tells every client what changed. Those who watch the same chat and miss nothing get the same frames, made once; whoever comes new, was away or
 * lost count is caught up from the store.
 */
export function createLine(ports: Pick<Ports, 'lists' | 'firstLists' | 'olderLists' | 'listsAround' | 'cursor' | 'rowsSince' | 'rowsOf' | 'onChange'>) {
  const chats = new Map<string, Watched>();
  const listeners = new Set<Listener>();
  /** Who has not been told any list yet, and how far it was told on an earlier line. */
  const fresh = new Map<Listener, Stand | null>();
  /** What was asked for, answered after the news that is on its way. */
  let asked: { listener: Listener; answer: () => Lists & Pick<ListsFrame, 'gone' | 'older'> }[] = [];
  /** This life of the core, and for each line that changed in it the last change. */
  const run = newId();
  let rev = 0;
  /** Up to here everybody has been told, but for who is `fresh`. */
  let told = 0;
  const changedIn = { projects: new Map<string, number>(), chats: new Map<string, number>(), goals: new Map<string, number>(), surfaces: new Map<string, number>() };
  let lines: Which = nothing();
  let timer: NodeJS.Timeout | undefined;
  let last = 0;

  const stop = ports.onChange((change) => {
    rev++;
    for (const kind of kinds) for (const id of change[kind]) changedIn[kind].set(id, rev);
    if (listeners.size === 0) return;
    for (const kind of kinds) lines[kind].push(...change[kind]);
    for (const rows of change.rows) note(rows);
    soon();
  });

  function note({ chatId, itemIds, grown }: Change['rows'][number]): void {
    const chat = chats.get(chatId);
    if (!chat) return;
    chat.news = true;
    for (const id of itemIds) {
      chat.changed.add(id);
      chat.grown.delete(id);
    }
    for (const { itemId, at, add } of grown) {
      if (chat.changed.has(itemId)) continue;
      const before = chat.grown.get(itemId);
      if (!before) chat.grown.set(itemId, { at, add });
      else if (before.at + before.add.length === at) before.add += add;
      else {
        chat.changed.add(itemId);
        chat.grown.delete(itemId);
      }
    }
  }

  function soon(): void {
    // Never longer than the pause: the clock of a computer can be set back.
    timer ??= setTimeout(tell, Math.min(pause, Math.max(0, last + pause - Date.now())));
  }

  function tell(): void {
    timer = undefined;
    last = Date.now();
    try {
      tellLists();
      told = rev;
    } catch (error) {
      // Told with the next news, all of it.
      for (const listener of listeners) if (!fresh.has(listener)) fresh.set(listener, { run, rev: told });
      console.error('The lists could not be read:', error);
    }
    for (const [chatId, chat] of chats) {
      try {
        tellRows(chatId, chat);
      } catch (error) {
        // Everybody is caught up from the store at the next change.
        for (const listener of chat.inStep) chat.behind.set(listener, { cursor: chat.told, wants: new Set() });
        chat.inStep.clear();
        console.error(`The rows of chat ${chatId} could not be read:`, error);
      }
    }
  }

  function tellLists(): void {
    const changed = lines;
    lines = nothing();
    if (countOf(changed) > mostLines) for (const listener of listeners) fresh.set(listener, null);
    else if (countOf(changed) > 0 && listeners.size > fresh.size) {
      const frame = listsOf(ports.lists(changed), changed);
      for (const listener of listeners) if (!fresh.has(listener)) listener.send(frame);
    }
    if (fresh.size > 0) {
      let first: string | undefined;
      for (const [listener, known] of [...fresh]) {
        const missed = known?.run === run ? since(known.rev) : null;
        if (missed && countOf(missed) <= mostLines) listener.send(listsOf(ports.lists(missed), missed));
        else listener.send((first ??= write({ type: 'lists', whole: true, stand: { run, rev }, ...ports.firstLists(), gone: [] })));
        fresh.delete(listener);
      }
    }
    const answers = asked;
    asked = [];
    for (const { listener, answer } of answers) if (listeners.has(listener)) listener.send(write({ type: 'lists', whole: false, ...answer() }));
  }

  const since = (known: number): Which => {
    const later = (kind: keyof Which) => [...changedIn[kind]].filter(([, at]) => at > known).map(([id]) => id);
    return { projects: later('projects'), chats: later('chats'), goals: later('goals'), surfaces: later('surfaces') };
  };

  /** What is there of these lines, and what is not there any more. */
  function listsOf({ surfaces, ...now }: Lists, which: Which): string {
    const there = new Set([...now.projects, ...now.chats, ...now.goals, ...surfaces].map((line) => line.id));
    const gone = [...new Set(kinds.flatMap((kind) => which[kind]))].filter((id) => !there.has(id));
    return write({ type: 'lists', whole: false, stand: { run, rev }, ...now, ...(surfaces.length > 0 && { surfaces }), gone });
  }

  function tellRows(chatId: string, chat: Watched): void {
    if (!chat.news && chat.behind.size === 0) return;
    const now = ports.cursor(chatId);
    // Not there yet, for whoever watches a chat that is just being made.
    if (!now) return;
    if (chat.inStep.size > 0) {
      const frames = framesFor(chatId, chat, now).map(write);
      for (const listener of chat.inStep) for (const frame of frames) listener.send(frame);
    }
    for (const [listener, { cursor, wants }] of chat.behind) {
      const since = ports.rowsSince(chatId, cursor)!;
      const items = new Map(since.items.map((item) => [item.itemId, item]));
      for (const item of ports.rowsOf(chatId, [...wants].filter((id) => !items.has(id)))) items.set(item.itemId, item);
      listener.send(write({ type: 'rows', chatId, cursor: since.cursor, reset: since.reset, items: [...items.values()] }));
      chat.inStep.add(listener);
    }
    chat.behind.clear();
    chat.told = now;
    chat.changed.clear();
    chat.grown.clear();
    chat.news = false;
  }

  function framesFor(chatId: string, chat: Watched, now: Cursor): ServerFrame[] {
    // Only the last frame moves the client's cursor: cut off in between, it asks again from where it stood.
    const grows = (cursor: Cursor) => [...chat.grown].map(([itemId, more]): ServerFrame => ({ type: 'grow', chatId, itemId, ...more, cursor }));
    if (chat.changed.size === 0 && now.epoch === chat.told.epoch) {
      const frames = grows(chat.told);
      const end = frames.at(-1);
      if (end?.type === 'grow') end.cursor = now;
      return frames;
    }
    const { reset, items, cursor } = ports.rowsSince(chatId, chat.told)!;
    if (reset) return [{ type: 'rows', chatId, cursor, reset, items }];
    const rows = items.filter((item) => !chat.grown.has(item.itemId));
    return [...grows(chat.told), { type: 'rows', chatId, cursor, reset, items: rows }];
  }

  function leave(listener: Listener, chatId: string): void {
    const chat = chats.get(chatId);
    if (!chat) return;
    chat.inStep.delete(listener);
    chat.behind.delete(listener);
    if (chat.inStep.size + chat.behind.size === 0) chats.delete(chatId);
  }

  return {
    /** `known`: how far it was told on an earlier line. */
    join(listener: Listener, known: Stand | null): void {
      listeners.add(listener);
      fresh.set(listener, known);
      soon();
    },
    older(listener: Listener, part: ListPart, after: Spot | null): void {
      asked.push({ listener, answer() {
        const { next, ...some } = ports.olderLists(part, after);
        return { ...some, gone: [], older: { ...part, next } };
      } });
      soon();
    },
    lines(listener: Listener, chats: string[], goals: string[], surfaces: string[]): void {
      asked.push({ listener, answer() {
        const some = ports.listsAround(chats, goals, surfaces);
        const there = new Set([...some.chats, ...some.goals, ...some.surfaces].map(({ id }) => id));
        return { ...some, gone: [...chats, ...goals, ...surfaces].filter((id) => !there.has(id)) };
      } });
      soon();
    },
    leave(listener: Listener): void {
      listeners.delete(listener);
      fresh.delete(listener);
      for (const chatId of [...chats.keys()]) leave(listener, chatId);
    },
    watch(listener: Listener, chatId: string, cursor: Cursor | null): void {
      const chat = chats.get(chatId) ?? { told: { epoch: 0, seq: 0 }, inStep: new Set(), behind: new Map(), changed: new Set(), grown: new Map(), news: false };
      chats.set(chatId, chat);
      chat.inStep.delete(listener);
      chat.behind.set(listener, { cursor, wants: new Set() });
      soon();
    },
    unwatch: leave,
    /** Sends this row whole, with the next news of the chat. */
    row(listener: Listener, chatId: string, itemId: string): void {
      const chat = chats.get(chatId);
      if (!chat) return;
      const place = chat.behind.get(listener);
      if (place) place.wants.add(itemId);
      else if (chat.inStep.delete(listener)) chat.behind.set(listener, { cursor: chat.told, wants: new Set([itemId]) });
      soon();
    },
    close(): void {
      stop();
      clearTimeout(timer);
    },
  };
}

const countOf = (which: Which): number => new Set(kinds.flatMap((kind) => which[kind])).size;
const nothing = (): Which => ({ projects: [], chats: [], goals: [], surfaces: [] });

const write = (frame: ServerFrame) => JSON.stringify(frame);
