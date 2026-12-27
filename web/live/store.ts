import type { Cursor, Item } from '../../protocol/items.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import type { Action, ChatLine, ClientFrame, ListPart, Page, ProjectLine, ServerFrame, Spot, Stand } from '../../protocol/wire.ts';
import type { LineState, Reason } from './connection.ts';
import type { LastSeen } from './last-seen.ts';
import { isLoose } from './loose.ts';
import { createSurfaces } from './surfaces.ts';
import { createWaiting } from './waiting.ts';

/** What the core has told so far: who waits, who works and who was last at once, older ones when they are looked at (`older`). */
export interface Lists {
  /** Those of the person. */
  projects: ProjectLine[];
  /** Those of the chats that belong to none, one for each computer that has some (`loose.ts`). */
  loose?: ProjectLine[];
  chats: ChatLine[];
  goals: GoalLine[];
  surfaces: SurfaceLine[];
}

/** What a page sees of a chat. The same object as long as nothing in it changed, and so is every row. */
export interface ChatView {
  rows: Item[];
  /** False until the first rows came: an empty chat is one that is loaded and has none. */
  isLoaded: boolean;
  /** There is nothing older. */
  isComplete: boolean;
  older: 'idle' | 'loading' | 'failed';
  /** What is new in it may have come while the page was put away: nobody saw it come. */
  isMissed?: boolean;
  /** From this seq on every row is here. Older ones may stand among them, one by one. */
  from?: number;
}

interface Kept {
  rows: Map<string, Item>;
  cursor: Cursor | null;
  /** From this seq on there is no hole. Rows before it are known one by one only, and seen when they are needed: questions always. */
  from: number;
  isComplete: boolean;
  older: ChatView['older'];
  /** Rows asked for whole that have not come. */
  wants: Set<string>;
  watchers: number;
  leftAt: number;
  view: ChatView;
  isStale: boolean;
  /** Rows of the view of which only the text has grown since: they keep their place. */
  grown: Set<string>;
  /** From what this device kept: drawn, and asked for as if nothing were known. */
  isOld?: boolean;
  /** From the moment the page is put away until the core has told, to a page that is looked at, what came since. */
  isMissed: boolean;
}

const mostKept = 10;
const keptFor = 30 * 60_000;
const nothing: ChatView = { rows: [], isLoaded: false, isComplete: false, older: 'idle' };
const kinds = ['projects', 'chats', 'goals', 'surfaces'] as const;

export type Store = ReturnType<typeof createStore>;

/** `more`: older ones can be asked for. */
export type PartState = 'more' | 'loading' | 'all';
const nameOf = ({ of, projectId }: ListPart) => (projectId === null ? of : `${of} ${projectId}`);

/** What the core has told, for the page to draw. It keeps no truth of its own. */
export function createStore(parts: {
  send(frame: ClientFrame): void;
  show(chatId: string | null): void;
  /** The rows before this seq. */
  page(chatId: string, before: number, most: number): Promise<Page>;
  act(action: Action): Promise<void>;
}) {
  const listeners = new Set<() => void>();
  const chats = new Map<string, Kept>();
  const waiting = createWaiting();
  const noLines = () => ({ projects: new Map<string, ProjectLine>(), chats: new Map<string, ChatLine>(), goals: new Map<string, GoalLine>(), surfaces: new Map<string, SurfaceLine>() });
  let lines = noLines();
  let lists: Lists = { projects: [], chats: [], goals: [], surfaces: [] };
  const surfaces = createSurfaces(parts);
  let stand: Stand | undefined;
  /** The core may have more than it told. */
  let isPartial = true;
  const listParts = new Map<string, { state: PartState; next: Spot | null }>();
  /** Lines somebody asked for that the core has not told, and whether it was asked; and those it said are not there. */
  const wanted = { chats: new Map<string, boolean>(), goals: new Map<string, boolean>(), surfaces: new Map<string, boolean>() };
  const absent = new Set<string>();
  let isAsking = false;
  let line: LineState = { is: 'new' };
  let onScreen: string[] = [];
  let isSeen = true;
  let drawing = 0;

  function publish(): void {
    cancelAnimationFrame(drawing);
    drawing = 0;
    for (const chat of chats.values()) {
      if (chat.isStale) chat.view = viewOf(chat);
      else if (chat.grown.size > 0) chat.view = grownView(chat);
    }
    for (const listener of listeners) listener();
  }

  function fresh(): Kept {
    return { rows: new Map(), cursor: null, from: 0, isComplete: false, older: 'idle', wants: new Set(), watchers: 0, leftAt: 0, view: nothing, isStale: false, grown: new Set(), isMissed: false };
  }

  function want(chatId: string, chat: Kept, itemId: string): void {
    if (chat.wants.has(itemId)) return;
    chat.wants.add(itemId);
    parts.send({ type: 'row', chatId, itemId });
  }

  /** A row needs its turn and its helper, which may stand further up than what is loaded. */
  function wantNeeded(chatId: string, chat: Kept, items: Item[]): void {
    for (const { turnId, parent } of items) for (const id of [turnId, parent]) if (id && !chat.rows.has(id)) want(chatId, chat, id);
  }

  function need(kind: keyof typeof wanted, id: string): void {
    if (!isPartial || absent.has(id) || wanted[kind].has(id)) return;
    wanted[kind].set(id, false);
    if (isAsking) return;
    isAsking = true;
    queueMicrotask(askForLines);
  }
  function askForLines(): void {
    isAsking = false;
    if (line.is !== 'on') return;
    const take = (kind: keyof typeof wanted) => {
      const ids = [...wanted[kind]].filter(([, isAsked]) => !isAsked).map(([id]) => id).slice(0, 500);
      for (const id of ids) wanted[kind].set(id, true);
      return ids;
    };
    const frame = { type: 'lines', chats: take('chats'), goals: take('goals'), surfaces: take('surfaces') } as const;
    if (frame.chats.length + frame.goals.length + frame.surfaces.length > 0) parts.send(frame);
  }
  /** With the line went the answers. */
  function forgetAsked(): void {
    for (const ids of Object.values(wanted)) for (const id of ids.keys()) ids.set(id, false);
    for (const part of listParts.values()) if (part.state === 'loading') part.state = 'more';
  }

  function takeLists(frame: Extract<ServerFrame, { type: 'lists' }>): void {
    stand = frame.stand ?? stand;
    if (frame.whole) {
      isPartial = frame.next !== undefined;
      absent.clear();
      listParts.clear();
      if (frame.next !== undefined) listParts.set('chats', { state: frame.next ? 'more' : 'all', next: frame.next });
    }
    if (frame.older) listParts.set(nameOf(frame.older), { state: frame.older.next ? 'more' : 'all', next: frame.older.next });
    for (const id of frame.gone) absent.add(id);
    for (const kind of ['chats', 'goals', 'surfaces'] as const) {
      const told = (frame[kind] ?? []).map(({ id }) => id);
      for (const id of told) absent.delete(id);
      for (const id of [...frame.gone, ...told]) wanted[kind].delete(id);
    }
    const before = lines;
    const next = { projects: new Map(before.projects), chats: new Map(before.chats), goals: new Map(before.goals), surfaces: new Map(before.surfaces) };
    let hasNews = false;
    for (const kind of kinds) {
      const mine = next[kind] as Map<string, { id: string }>;
      const told = frame[kind] ?? [];
      const there = new Set(told.map(({ id }) => id));
      const gone = frame.whole ? [...mine.keys()].filter((id) => !there.has(id)) : frame.gone;
      let changed = false;
      for (const id of gone) {
        // Written halfway and never kept. Any other that is not told of may only be an older one.
        if (kind === 'surfaces' && before.surfaces.get(id)?.beingMadeIn) surfaces.forget(id);
        changed = mine.delete(id) || changed;
      }
      for (const one of told) {
        // A whole list after a lost line is mostly what is known.
        if (JSON.stringify(mine.get(one.id)) === JSON.stringify(one)) continue;
        mine.set(one.id, one);
        changed = true;
      }
      if (changed) lists = { ...lists, [kind]: [...mine.values()] };
      if (changed && kind === 'projects') lists = { ...lists, projects: lists.projects.filter(({ id }) => !isLoose(id)), loose: lists.projects.filter(({ id }) => isLoose(id)) };
      hasNews ||= changed;
    }
    if (!hasNews) return void ((frame.whole || frame.older || frame.gone.length > 0) && publish());
    lines = next;
    // What is drawn around a line that has just changed may be older than anything told so far.
    for (const { parentChatId } of frame.chats) if (parentChatId && !next.chats.has(parentChatId)) need('chats', parentChatId);
    for (const { leadChatId } of frame.goals) if (!next.chats.has(leadChatId)) need('chats', leadChatId);
    for (const id of before.chats.keys()) if (!next.chats.has(id) && !chats.get(id)?.watchers) chats.delete(id);
    for (const chatId of waiting.chatIds()) {
      const now = next.chats.get(chatId);
      if (!now) continue;
      const queued = new Set(now.queue.map(({ id }) => id));
      const was = before.chats.get(chatId)?.state;
      // Its row may be further up than what is loaded; with the turn over, nothing is on its way any more.
      const isOver = (now.state === 'resting' || now.state === 'lost') && (was === 'working' || was === 'asking');
      waiting.keep(chatId, (one) => !queued.has(one.action.message.id) && !(isOver && one.state === 'accepted'));
    }
    publish();
  }

  function takeRows({ chatId, cursor, reset, items }: Extract<ServerFrame, { type: 'rows' }>): void {
    const chat = chats.get(chatId);
    if (!chat) return;
    if (reset) {
      chat.rows.clear();
      chat.wants.clear();
      chat.from = items[0]?.firstSeq ?? cursor.seq + 1;
      chat.isComplete = items.length === 0 || chat.from <= 1;
      chat.older = 'idle';
      waiting.keep(chatId, (one) => one.state !== 'accepted');
    }
    for (const item of items) {
      chat.rows.set(item.itemId, item);
      chat.wants.delete(item.itemId);
    }
    chat.cursor = cursor;
    chat.isOld = false;
    chat.isStale = true;
    wantNeeded(chatId, chat, items);
    const came = new Set(items.map((item) => item.kind === 'words' && item.body.messageId));
    waiting.keep(chatId, (one) => !came.has(one.action.message.id));
    // This view still says so, and is the last one.
    chat.view = viewOf(chat);
    if (isSeen) chat.isMissed = false;
    publish();
  }

  function takeGrown({ chatId, itemId, at, add, cursor }: Extract<ServerFrame, { type: 'grow' }>): void {
    const chat = chats.get(chatId);
    if (!chat) return;
    chat.cursor = cursor;
    const row = chat.rows.get(itemId);
    if ((row?.kind !== 'words' && row?.kind !== 'thought') || row.body.text.length !== at) return want(chatId, chat, itemId);
    chat.rows.set(itemId, { ...row, body: { ...row.body, text: row.body.text + add } } as Item);
    chat.grown.add(itemId);
    drawing ||= requestAnimationFrame(publish);
  }

  function leave(chatId: string, isShown: boolean): void {
    const chat = chats.get(chatId);
    if (isShown) {
      onScreen.splice(onScreen.lastIndexOf(chatId), 1);
      parts.show(onScreen.at(-1) ?? null);
    }
    if (!chat || --chat.watchers > 0) return;
    chat.leftAt = Date.now();
    parts.send({ type: 'unwatch', chatId });
    // To the end: so the first one is the one that was left first.
    chats.delete(chatId);
    chats.set(chatId, chat);
    for (const [id, one] of [...chats]) {
      if (one.watchers === 0 && (chats.size > mostKept || Date.now() - one.leftAt > keptFor)) chats.delete(id);
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    lists: () => lists,
    chat: (id: string) => lines.chats.get(id),
    goal: (id: string) => lines.goals.get(id),
    surface: (id: string) => lines.surfaces.get(id),
    surfaces,
    /** The page was away, and what came to this chat meanwhile is not here yet. */
    isBehind: (chatId: string) => chats.get(chatId)?.isMissed ?? false,
    view: (chatId: string) => chats.get(chatId)?.view ?? nothing,
    waiting: waiting.of,
    line: () => line,
    /** What a new line can go on from. */
    known: () => stand,
    /** What was told so far, for the next page of this device: the chats looked at last stand first. */
    told: (): Pick<LastSeen, 'stand' | 'lists' | 'chats'> => ({
      stand,
      lists: {
        type: 'lists', whole: true, projects: [...lines.projects.values()], chats: [...lines.chats.values()], goals: [...lines.goals.values()], surfaces: [...lines.surfaces.values()].filter((one) => !one.beingMadeIn), gone: [],
        ...(isPartial && { next: listParts.get('chats')?.next ?? null }),
      },
      chats: [...chats].filter(([, chat]) => chat.cursor !== null && !chat.isOld).toSorted(([, a], [, b]) => b.watchers - a.watchers || b.leftAt - a.leftAt).map(([chatId, chat]) => ({ chatId, cursor: chat.cursor!, items: chat.view.rows })),
    }),
    /** Before the first line: what the page before this one was told. */
    begin({ stand: before, lists: told, chats: rows }: LastSeen): void {
      takeLists({ ...told, stand: before });
      stand = before;
      for (const { chatId, cursor, items } of rows) {
        const chat = { ...fresh(), leftAt: Date.now(), watchers: chats.get(chatId)?.watchers ?? 0 };
        chats.set(chatId, chat);
        takeRows({ type: 'rows', chatId, cursor, reset: true, items });
        // What stands further up may be there, and what was wanted for these rows comes with the new ones.
        Object.assign(chat, { isOld: true, isComplete: false });
        chat.wants.clear();
        chat.view = viewOf(chat);
      }
    },
    /** A question that a ring has brought along, for a chat whose rows are not here yet. */
    takeAsk(chatId: string, item: Item): void {
      const chat = chats.get(chatId) ?? fresh();
      if (item.kind !== 'ask' || (chat.cursor && !chat.isOld) || chat.rows.has(item.itemId)) return;
      chats.set(chatId, chat);
      chat.rows.set(item.itemId, item);
      if (chat.cursor === null) Object.assign(chat, { cursor: { epoch: 0, seq: 0 }, isOld: true });
      chat.view = viewOf(chat);
      publish();
    },
    /** Asks for the line of this chat, goal or surface, which may be older than what was told. */
    need,
    /** There is no such chat or goal, as far as the core said. */
    isAbsent: (id: string) => absent.has(id) || !isPartial,
    partOf(part: ListPart): PartState {
      if (!isPartial) return 'all';
      const isWithin = part.of === 'chats' && listParts.get('chats')?.state === 'all';
      return isWithin ? 'all' : (listParts.get(nameOf(part))?.state ?? 'more');
    },
    /** The next older ones of this part of the lists. */
    older(part: ListPart): void {
      const name = nameOf(part);
      const { state = 'more', next = null } = listParts.get(name) ?? {};
      if (state !== 'more' || line.is !== 'on') return;
      listParts.set(name, { state: 'loading', next });
      parts.send({ type: 'older', ...part, after: next });
      publish();
    },

    hear(frame: ServerFrame): void {
      if (frame.type === 'lists') takeLists(frame);
      else if (frame.type === 'rows') takeRows(frame);
      else if (frame.type === 'grow') takeGrown(frame);
      else if (frame.type === 'surface') surfaces.hear(frame);
    },
    /** What a new line has to be told. */
    again: (): ClientFrame[] => [
      ...[...chats].filter(([, chat]) => chat.watchers > 0).flatMap(([chatId, chat]) => watchFrames(chatId, chat)),
      ...surfaces.again(),
    ],
    setLine(next: LineState): void {
      line = next;
      if (next.is === 'away') forgetAsked();
      if (next.is === 'signed-out') {
        [stand, isPartial] = [undefined, true];
        for (const known of [listParts, ...Object.values(wanted), absent]) known.clear();
        lines = noLines();
        lists = { projects: [], chats: [], goals: [], surfaces: [] };
        surfaces.clear();
        waiting.clear();
        for (const [chatId, { watchers }] of [...chats]) {
          if (watchers > 0) chats.set(chatId, { ...fresh(), watchers });
          else chats.delete(chatId);
        }
      }
      publish();
      if (next.is === 'on') askForLines();
    },
    /** Looked at again, it asks what came meanwhile: only the answer says where that ends. A new line asks by itself. */
    sight(isNow: boolean): void {
      isSeen = isNow;
      for (const [chatId, chat] of chats) {
        if (chat.watchers === 0) continue;
        if (!isSeen) chat.isMissed = true;
        else if (line.is === 'on') parts.send({ type: 'watch', chatId, after: chat.isOld ? null : chat.cursor });
      }
    },
    /** Gives back what ends it. Not `isShown`: something of it is needed beside another chat, and what is new in it stays unseen. */
    watch(chatId: string, isShown = true): () => void {
      const chat = chats.get(chatId) ?? fresh();
      chats.set(chatId, chat);
      if (chat.watchers++ === 0) for (const frame of watchFrames(chatId, chat)) parts.send(frame);
      if (isShown) {
        onScreen.push(chatId);
        parts.show(chatId);
      }
      return () => leave(chatId, isShown);
    },
    async loadOlder(chatId: string, most = 60): Promise<void> {
      const chat = chats.get(chatId);
      if (!chat?.cursor || chat.isComplete || chat.older === 'loading') return;
      const { from, cursor } = chat;
      // Read anew meanwhile: then this page belongs to rows that are gone.
      const isMeant = () => chat.from === from && chat.older === 'loading';
      const become = (older: Kept['older']) => {
        chat.older = older;
        chat.isStale = true;
        publish();
      };
      become('loading');
      let page;
      try {
        page = await parts.page(chatId, from, most);
      } catch {
        if (isMeant()) become('failed');
        return;
      }
      if (!isMeant()) return;
      // Taken back meanwhile, and the line is about to say so.
      if (page.epoch !== cursor.epoch) return become('idle');
      // What is here came over the line and is as new or newer.
      for (const item of page.items) if (!chat.rows.has(item.itemId)) chat.rows.set(item.itemId, item);
      chat.from = page.items[0]?.firstSeq ?? from;
      chat.isComplete = !page.more;
      wantNeeded(chatId, chat, page.items);
      become('idle');
    },
    /** A message stands in its chat before the core knows of it. */
    begins(action: Action, error?: Reason): void {
      if (!('message' in action)) return;
      waiting.begins(action, error);
      publish();
    },
    answered(action: Action, error?: Reason): void {
      if (!('message' in action)) return;
      waiting.answered(action, error);
      publish();
    },
    dropWaiting(chatId: string, messageId: string): void {
      waiting.keep(chatId, (one) => one.action.message.id !== messageId);
      publish();
    },
  };
}

const watchFrames = (chatId: string, chat: Kept): ClientFrame[] => [
  { type: 'watch', chatId, after: chat.isOld ? null : chat.cursor },
  ...[...chat.wants].map((itemId): ClientFrame => ({ type: 'row', chatId, itemId })),
];

/** The same view with the new text in it. While an agent writes this is asked for many times a second, in a chat of any length. */
function grownView({ view, rows, grown, isMissed }: Kept): ChatView {
  const next = view.rows.map((row) => (grown.has(row.itemId) ? rows.get(row.itemId)! : row));
  grown.clear();
  return { ...view, rows: next, isMissed };
}

function viewOf(chat: Kept): ChatView {
  chat.isStale = false;
  chat.grown.clear();
  const shown = new Set([...chat.rows.values()].filter((item) => item.firstSeq >= chat.from || item.kind === 'ask'));
  // A set also gives what is added while it is walked: the turn of a helper of a helper.
  for (const { turnId, parent } of shown) {
    for (const id of [turnId, parent]) {
      const needed = id && chat.rows.get(id);
      if (needed) shown.add(needed);
    }
  }
  const rows = [...shown].sort((a, b) => a.firstSeq - b.firstSeq);
  return { rows, isLoaded: chat.cursor !== null, isComplete: chat.isComplete, older: chat.older, isMissed: chat.isMissed, from: chat.from };
}
