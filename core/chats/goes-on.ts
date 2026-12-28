import type { Adapter, OutsideChat, OutsideEvent } from '../../adapters/contract.ts';
import type { Item } from '../../protocol/items.ts';
import { inTerminal } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { wordsIn } from '../words/words.ts';

/**
 * A chat of ours goes on in the agent's own program, and comes back. What stands in the agent's file and was not our doing is brought into the
 * chat, once, and the process that does not know of it gives way to one that does.
 */

/** A turn over there that has no end yet: somebody has written and the agent is at work, or was cut off a moment ago. */
export interface AtWork {
  turnId: string;
  /** Its name for a person. */
  agent: string;
}

/** A clock of the agent's file and ours for the same turn differ by the time a message takes from one to the other. */
const apart = 5_000;
/** So many parts of the file are read back for one that was never read so far. */
const mostParts = 20;

interface Turn {
  id: string;
  at: number;
  place: number;
  /** What the person wrote; empty: background work began it. */
  words: string;
  isOver: boolean;
  events: OutsideEvent[];
}

function turnsIn(events: OutsideEvent[]): Turn[] {
  const turns: Turn[] = [];
  for (const one of events) {
    const { event, at, place } = one;
    if (event.type === 'turn-began') turns.push({ id: event.turnId, at, place, words: '', isOver: false, events: [] });
    const turn = turns.at(-1);
    if (!turn) continue;
    turn.events.push(one);
    if (event.type === 'words' && event.who === 'person') turn.words = `${turn.words}\n${event.full ?? ''}`.trim();
    if (event.type === 'turn-over') turn.isOver = true;
  }
  return turns;
}

const bare = (text: string) => text.replace(/\s+/g, '');
/** What an agent writes down of a message has more in it at times, such as the names of its files. */
const isSame = (theirs: string, ours: string) => bare(theirs).includes(bare(ours)) || bare(ours).includes(bare(theirs));

export function goesOnIn(parts: {
  store: Store;
  adapters: ReadonlyMap<string, Adapter>;
  environment: NodeJS.ProcessEnv;
  language(): string;
  now(): number;
  /** Folds what was told in the agent's file into rows of this chat. */
  rowsOf(chatId: string, events: OutsideEvent[]): Item[];
}) {
  const { store, adapters, environment, language, now, rowsOf } = parts;
  const looking = new Map<string, Promise<AtWork | null>>();
  /** A turn runs, or a message of ours is on its way: what is new in the file may be that. */
  /** Its agent's own program runs beside it, and our own process tells what is done there. */
  const isInTerminal = (chatId: string) => store.settings.get(chatId, inTerminal) === true && store.chats.get(chatId)?.runOver === false;
  const isBusy = (chatId: string) => isInTerminal(chatId) || (store.chats.get(chatId)?.turnId ?? null) !== null || store.outbox.awaitsTurn(chatId) || store.outbox.hasGiven(chatId);

  /** Whether a turn of the file is the work of this chat itself. */
  function isOurs(chatId: string, { id, at, words }: Pick<Turn, 'at' | 'words'> & { id?: string }): boolean {
    if (id !== undefined && store.rowsOf(chatId, [id]).length > 0) return true;
    const its = store.outside.turnsSince(chatId, at - apart).filter(({ from, to }) => from - apart <= at && at <= (to ?? Infinity) + apart);
    return its.length > 0 && (words === '' || its.some((turn) => turn.words.length === 0 || turn.words.some((ours) => isSame(words, ours))));
  }

  /** The turns from this place on, and what was written beside them. */
  async function since(adapter: Adapter, found: OutsideChat, readTo: number | null, isKnown: (turn: Turn) => boolean) {
    const turns: Turn[] = [];
    const apart: { at: number; place: number; text: string }[] = [];
    for (let before: number | null = null, count = 0; count < mostParts; count++) {
      const page = await adapter.outsidePage!(found, before);
      const its = turnsIn(page.events);
      turns.unshift(...its);
      apart.unshift(...(page.apart ?? []));
      if (page.from === 0 || (readTo === null ? its.some(isKnown) : page.from <= readTo)) break;
      before = page.from;
    }
    return { turns, apart };
  }

  async function look(chatId: string): Promise<AtWork | null> {
    const chat = store.chats.get(chatId);
    const adapter = chat && adapters.get(chat.adapter);
    if (!chat?.agentSession || chat.resumeFrom || isBusy(chatId) || store.outside.waitsFor(chatId) !== null || !adapter?.outsideChat || !adapter.outsidePage) return null;
    const { agentSession } = chat;
    const found = await adapter.outsideChat(agentSession, environment);
    if (!found) return null;
    const readTo = store.outside.get(chat.adapter, agentSession)?.readTo ?? null;
    if (readTo !== null && found.size <= readTo) return null;

    const isKnown = (turn: Turn) => isOurs(chatId, turn);
    const { turns, apart } = await since(adapter, found, readTo, isKnown);
    if (isBusy(chatId)) return null;
    const lastKnown = turns.findLastIndex(isKnown);
    // Of a file that was never looked at only what stands behind our own last turn is somebody else's for certain: the rest may be a copy.
    let news = readTo !== null ? turns.filter((turn) => turn.place >= readTo && !isKnown(turn)) : lastKnown < 0 ? [] : turns.slice(lastKnown + 1);
    // A turn that nobody asked for may be one of our own process, which will tell of it itself.
    const first = news.findIndex((turn) => !turn.isOver || (turn.words === '' && !chat.runOver));
    const open = first < 0 ? undefined : news[first]!;
    if (open) news = news.slice(0, first);
    const upTo = open?.place ?? found.size;
    /** The agent goes on with some of it, so a process of ours that began before does not know that. */
    const isStale = news.some((turn) => !apart.some(({ place }) => place === turn.place));
    // Two wrote at once, and the agent goes on with one of them. Whoever goes back over there, at another time, is not meant.
    const beside = apart.filter(({ at, place, text }) => {
      if (place < (readTo ?? 0) || (open && place >= open.place)) return false;
      if (news.some((turn) => turn.place === place)) return true;
      return isOurs(chatId, { at, words: '' }) && (isStale || !isOurs(chatId, { at, words: text }));
    });

    const say = wordsIn(language());
    const agent = adapter.label;
    if (news.length > 0) {
      const line: OutsideEvent = { at: news[0]!.at, place: 0, event: { type: 'said', itemId: `there/${news[0]!.id}`, level: 'info', text: say('chat.wentOnThere', { agent }) } };
      if (!store.outside.goOn(chatId, agentSession, rowsOf(chatId, [line, ...news.flatMap(({ events }) => events)]), isStale)) return null;
    }
    for (const { at, place, text } of beside) {
      const itemId = `beside/${agentSession}/${place}`;
      if (store.rowsOf(chatId, [itemId]).length === 0) store.say(chatId, { itemId, level: 'warning', text: say('chat.writtenBeside', { text: text.slice(0, 500) }) }, Math.max(at, now()));
    }
    store.outside.readUpTo({ ...found, adapter: chat.adapter }, upTo);
    return open && open.words !== '' ? { turnId: open.id, agent } : null;
  }

  return {
    /**
     * To be asked before a message goes to the agent, when the chat is opened, and when one of its turns has ended. What came to an end over there is
     * in the rows then; given back is what has none yet.
     */
    look(chatId: string): Promise<AtWork | null> {
      const work = looking.get(chatId) ?? look(chatId).finally(() => looking.delete(chatId));
      looking.set(chatId, work);
      return work;
    },
  };
}
