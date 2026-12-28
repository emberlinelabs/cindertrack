import type { Adapter, OutsideChat, OutsideEvent } from '../../adapters/contract.ts';
import type { Item } from '../../protocol/items.ts';
import { aboutOf } from '../letters/read.ts';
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
  /** What the person wrote; empty: background work began it, or they sent a picture alone (`isAsked`). */
  words: string;
  isAsked: boolean;
  isOver: boolean;
  events: OutsideEvent[];
}

function turnsIn(events: OutsideEvent[]): Turn[] {
  const turns: Turn[] = [];
  for (const one of events) {
    const { event, at, place } = one;
    if (event.type === 'turn-began') turns.push({ id: event.turnId, at, place, words: '', isAsked: false, isOver: false, events: [] });
    const turn = turns.at(-1);
    if (!turn) continue;
    turn.events.push(one);
    if (event.type === 'words' && event.who === 'person') Object.assign(turn, { words: `${turn.words}\n${event.full ?? ''}`.trim(), isAsked: true });
    if (event.type === 'turn-over') turn.isOver = true;
  }
  return turns;
}

const bare = (text: string) => text.replace(/\s+/g, '');
/** What an agent writes down of a message has more in it at times, such as the names of its files. */
const isSame = (theirs: string, ours: string) => bare(theirs).includes(bare(ours)) || bare(ours).includes(bare(theirs));
const isOrder = (text: string) => /^\s*\/[^\s/]/.test(text);

/** What the agent itself said in a turn, message by message. */
function answersIn(events: OutsideEvent[]): string[] {
  const texts = new Map<string, string>();
  for (const { event } of events) if (event.type === 'words' && event.who === 'agent' && !event.parent) texts.set(event.itemId, event.full ?? (texts.get(event.itemId) ?? '') + (event.add ?? ''));
  return [...texts.values()].filter(bare);
}
/** Whether this row shows it. */
function isShownBy(row: Item, { event }: OutsideEvent): boolean {
  if (event.type === 'act') return row.kind === 'act' && (event.state === 'running' || row.body.state === event.state) && row.body.act.kind === event.act.kind && aboutOf(row.body.act) === aboutOf(event.act);
  if (event.type !== 'words' && event.type !== 'thought') return false;
  return row.kind === event.type && !(event.type === 'words' && row.kind === 'words' && row.body.who !== event.who) && bare(row.body.text) === bare(event.full ?? event.add ?? '');
}
const isOfPerson = ({ event }: OutsideEvent) => event.type === 'words' && event.who === 'person';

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
  function isOurs(chatId: string, turn: Pick<Turn, 'at' | 'words'> & Partial<Turn>): boolean {
    if (turn.id !== undefined && store.rowsOf(chatId, [turn.id]).length > 0) return true;
    const its = nearTo(chatId, turn.at);
    if (its.length === 0) return false;
    // What stands in the file of a service may be of any window of it, and is passed over only where it is surely ours.
    if (isAlone(chatId)) return isNobodys(chatId, turn) || ownOf(chatId, turn) !== undefined;
    return turn.words === '' || its.some(({ words }) => words.length === 0) || ownOf(chatId, turn) !== undefined;
  }
  /** Its agent has a service that goes on without us (`Abilities.goesOnAlone`). */
  const isAlone = (chatId: string) => adapters.get(store.chats.get(chatId)!.adapter)?.abilities.goesOnAlone === true;
  /** Nobody wrote anything. In the file of a service a picture alone counts as asked. */
  const isNobodys = (chatId: string, { words, isAsked }: Pick<Turn, 'words'> & Partial<Turn>) => words === '' && !(isAsked && isAlone(chatId));
  /** The turns of this chat since then. Of a service only its own: it writes also while another agent is at work here. */
  function oursSince(chatId: string, at: number) {
    const { adapter } = store.chats.get(chatId)!;
    const all = store.outside.turnsSince(chatId, at);
    return isAlone(chatId) ? all.filter((turn) => turn.adapter === adapter) : all;
  }
  const nearTo = (chatId: string, at: number) => oursSince(chatId, at - apart).filter(({ from, to }) => from - apart <= at && at <= (to ?? Infinity) + apart);
  /**
   * The turn of ours that this one of the file is, by what the person wrote. For an order, such as "/retry", an agent may write down what it stands for, and
   * of a note with a refusal we keep no words of the person: then by its time and the same answer, of which we may have the beginning only.
   */
  function ownOf(chatId: string, { at, words, isAsked = false, isOver = false, events = [] }: Pick<Turn, 'at' | 'words'> & Partial<Turn>) {
    // Several can have words that fit, such as one that was stopped and sent again with more: then the one with just these, and of those the last that had begun by then.
    const isJust = (turn: { words: string[] }) => Number(turn.words.some((ours) => bare(ours) === bare(words)));
    const its = nearTo(chatId, at).sort((a, b) => isJust(b) - isJust(a) || Number(b.from <= at) - Number(a.from <= at) || b.from - a.from);
    // A picture alone is one of ours that had no words either.
    if (words === '') return isAsked ? its.find((turn) => turn.words.length > 0 && !turn.words.some(bare)) : undefined;
    const answers = answersIn(events);
    const isAnsweredSo = (turnId: string) => {
      const ours = store.rowsIn(chatId, turnId).flatMap((row) => (row.kind === 'words' && row.body.who === 'agent' && !row.parent && bare(row.body.text) ? [row.body.text] : []));
      return ours.some((one) => answers.some((other) => bare(other).startsWith(bare(one)))) || (isOver && ours.length === 0 && answers.length === 0);
    };
    // Without words of ours any would do. So a service has to name the files that went alone.
    const namesFiles = (turnId: string) => store.rowsIn(chatId, turnId).some((row) => row.kind === 'words' && row.body.who === 'person' && row.body.files.some((file) => words.includes(file.path)));
    const isSaid = (ours: string, turnId: string) => isSame(words, ours) && (ours !== '' || !isAlone(chatId) || namesFiles(turnId));
    // The order first: for "/retry" the words are those of the turn before it, which may be near as well.
    return its.find(({ itemId, from, to, words: ours }) => from <= at && at <= (to ?? Infinity) && (ours.some(isOrder) || (!ours.some(bare) && isAlone(chatId))) && isAnsweredSo(itemId)) ??
      its.find((turn) => turn.words.some((ours) => isSaid(ours, turn.itemId)));
  }

  /** The turns of ours behind this one of the file for which a service writes none of its own: nobody wrote anything, or an order, such as to compact. What they made it write stands in this one. */
  const behind = (chatId: string, turn: Turn, next: Turn | undefined) => oursSince(chatId, turn.at).sort((a, b) => a.from - b.from)
    .filter(({ itemId, from, words }) => from > turn.at && from < (next?.at ?? Infinity) && words.every(isOrder) && !itemId.startsWith(restOfThat(turn)));
  /** How what was brought in of a turn is called, with its place behind it. */
  const restOfThat = ({ id }: Turn) => `${id}-rest-`;
  /** The turn of ours that ended here before the service was done with it: this one of the file, or one behind it. */
  function cutOf(chatId: string, turn: Turn, next?: Turn) {
    const isCut = ({ how }: { how: string }) => how !== 'done' && how !== 'running';
    // First which one it is, and only then whether that was cut.
    const own = ownOf(chatId, turn);
    const cut = own && isCut(own) ? own : behind(chatId, turn, next).find(isCut);
    return cut && cut.to !== null ? { ...cut, to: cut.to } : undefined;
  }
  /**
   * What a service said and did in such a turn afterwards, from this place of its file on. Null: nothing, or it is not done yet. Left out is only what a row
   * shows, each for one thing, or what a turn of ours surely made it write: when something was written says nothing about whose it is.
   */
  function restOf(chatId: string, turn: Turn, next: Turn | undefined, readTo: number): Turn | null {
    const cut = turn.isOver ? cutOf(chatId, turn, next) : undefined;
    const over = turn.events.at(-1)!;
    if (!cut || over.event.type !== 'turn-over') return null;
    const orders = behind(chatId, turn, next).filter(({ itemId }) => itemId !== cut.itemId);
    const rowsIn = (its: { itemId: string; to: number | null }[]) => its.flatMap(({ itemId, to }) => store.rowsIn(chatId, itemId).map((row) => ({ row, until: (to ?? Infinity) + apart })));
    const shown = rowsIn([cut, ...orders]);
    /** The agent writes a thing down a moment after it told us; what the person said into the turn it takes only at its next step. */
    const isShown = (one: OutsideEvent) => {
      const index = shown.findIndex(({ row, until }) => isShownBy(row, one) && (isOfPerson(one) || one.at <= until));
      if (index >= 0 && !(one.event.type === 'act' && one.event.state === 'running')) shown.splice(index, 1);
      return index >= 0;
    };
    // A compacting has the time of what it stands behind, so it is told by its place whether it came after the cut. Of those not read yet the first and the last are
    // ours, as many as there are rows of ours, less those that were passed over as ours before.
    const before = Math.max(-1, ...turn.events.filter(({ at, event }) => at <= cut.to && event.type !== 'folded' && event.type !== 'turn-over').map(({ place }) => place));
    const folds = turn.events.flatMap(({ place, event }) => (event.type === 'folded' && place > before ? [{ place, itemId: event.itemId }] : []));
    const rowsOfFolds = (its: typeof orders) => rowsIn(its).filter(({ row }) => row.kind === 'folded').length;
    const passed = folds.filter(({ place, itemId }) => place < readTo && store.rowsOf(chatId, [itemId]).length === 0).length;
    const ahead = rowsOfFolds([cut, ...orders.filter(({ from }) => from < cut.from)]);
    const after = rowsOfFolds(orders.filter(({ from }) => from > cut.from));
    const [oursFirst, oursLast] = [Math.max(0, ahead - passed), Math.max(0, after - Math.max(0, passed - ahead))];
    const unread = folds.filter(({ place }) => place >= readTo).map(({ itemId }) => itemId);
    const newFolds = unread.slice(oursFirst, Math.max(oursFirst, unread.length - oursLast));

    const events = turn.events.filter((one) => {
      if (one.event.type === 'turn-began' || one.event.type === 'turn-over') return false;
      if (one.event.type === 'folded') return newFolds.includes(one.event.itemId);
      const isQuestion = isOfPerson(one) && one.place === turn.events.find(isOfPerson)!.place;
      return !isShown(one) && !isQuestion && one.at > cut.to && one.place >= readTo;
    });
    // That it failed there is news too, when nothing else came.
    const first = events[0] ?? (over.event.error && over.at > cut.to && over.place >= readTo ? over : undefined);
    if (!first) return null;
    const id = `${restOfThat(turn)}${first.place}`;
    return { ...turn, isAsked: true, id, at: first.at, place: first.place, events: [{ ...first, event: { type: 'turn-began', turnId: id, woken: true } }, ...events, { ...over, event: { ...over.event, turnId: id } }] };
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
    const rests = isAlone(chatId) ? turns.flatMap((turn, index) => (turn.place < (readTo ?? 0) || isKnown(turn) ? (restOf(chatId, turn, turns[index + 1], readTo ?? 0) ?? []) : [])) : [];
    let news = [...rests, ...(readTo !== null ? turns.filter((turn) => turn.place >= readTo && !isKnown(turn)) : lastKnown < 0 ? [] : turns.slice(lastKnown + 1))].sort((a, b) => a.place - b.place);
    // A turn that nobody asked for may be one of our own process, which will tell of it itself.
    const first = news.findIndex((turn) => !turn.isOver || (isNobodys(chatId, turn) && !chat.runOver));
    const open = first < 0 ? undefined : news[first]!;
    if (open) news = news.slice(0, first);
    // The last one may go on without us: it is read again once it is done.
    const last = isAlone(chatId) ? turns.at(-1) : undefined;
    const upTo = open?.place ?? (last && !last.isOver && cutOf(chatId, last) ? last.place : found.size);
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
    return open && !isNobodys(chatId, open) ? { turnId: open.id, agent } : null;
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
