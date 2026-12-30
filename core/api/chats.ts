import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import type { Cursor } from '../../protocol/items.ts';
import { check } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { ApiKey } from '../store/api.ts';
import { wordsIn, type Say } from '../words/words.ts';
import { agentWish, type ApiGoals, type GoalPorts } from './goals.ts';
import type { Keys } from './keys.ts';
import { askIn, asWords, untilOf, type Open } from './view.ts';

const week = 7 * 24 * 60 * 60_000;
const row = 'api-chat';

const short = z.string().trim().min(1).max(200);
export const ChatWishSchema = z.strictObject({
  /** Its name, or its id. */
  project: short.optional(),
  repository: z.string().max(300).optional(),
  text: z.string().trim().min(1).max(20_000),
  ...agentWish,
}).refine(({ project, repository }) => (project === undefined) !== (repository === undefined), 'Name either a project or a repository.');

/** Kept with the chat, so that it goes with it. */
const RowSchema = z.object({ keyId: z.string(), repeatKey: z.string().nullable(), sent: z.unknown() });
type Row = z.infer<typeof RowSchema>;

/** What a program outside is told of a chat it began. No path on this computer is in it. */
export interface ChatView {
  chatId: string;
  title: string;
  /** `resting`: its last turn is over, and it waits for the next message. */
  state: 'working' | 'needs-you' | 'resting';
  question: { id: string; text: string; options: string[]; for: 'you' | 'person'; until: string | null } | null;
  /** How the last turn ended, null before the first has. */
  ended: 'done' | 'stopped' | 'failed' | 'lost' | null;
  why: string | null;
  /** Share of the plan's week, from 0 to 1. */
  used: number | null;
  branch: string | null;
}
export interface ChatEvent { id: string | null; event: 'chat' | 'words'; body: object }

export interface ChatPorts extends Pick<GoalPorts, 'store' | 'clock' | 'language' | 'act' | 'say'> {
  keys: Pick<Keys, 'get' | 'life'>;
  goals: ApiGoals;
  /** What these chats used since then. */
  spentBy(chatIds: Set<string>, since: number): { share: number | null };
}

export type ApiChats = ReturnType<typeof createApiChats>;

/** The chats that keys began. Everything is done by the functions of the app; here stands only what a key may, and until when: just as with its goals. */
export function createApiChats({ store, clock, keys, goals, language, act, say, spentBy }: ChatPorts) {
  const mine = new Map<string, Row>();
  const beginning = new Map<string, Promise<void>>();
  /** Calls off the end of the time for a question. */
  const late = new Map<string, { id: string; callOff(): void }>();
  let isClosed = false;

  // ---- How one stands

  function own(key: ApiKey, chatId: string): Row {
    const its = mine.get(chatId);
    if (its?.keyId !== key.id || !store.chats.get(chatId)) throw new Refusal(404, 'not-found', 'This key has begun no such chat.');
    return its;
  }

  function isAtWork(chatId: string): boolean {
    if (beginning.has(chatId)) return true;
    const [line] = store.chats.lines([chatId]);
    if (!line) return false;
    return line.state === 'working' || line.state === 'asking' || line.background.length > 0 || (line.queue.length > 0 && !line.queueHeld)
      || store.outbox.awaitsTurn(chatId) || store.chats.get(chatId)!.goesOnAt !== null || store.helpers.ofParent(chatId).some(({ state }) => state !== 'ended');
  }

  function view(key: ApiKey, chatId: string): ChatView {
    own(key, chatId);
    const { title, branch, createdAt } = store.chats.get(chatId)!;
    const open = askIn(store, chatId);
    const last = store.api.lastTurn(chatId)?.body;
    const { share } = spentBy(store.scheduleRuns.family(chatId), createdAt);
    const ended = last && ['done', 'stopped', 'failed', 'lost'].includes(last.how) ? (last.how as ChatView['ended']) : null;
    return {
      chatId, title, state: open ? 'needs-you' : isAtWork(chatId) ? 'working' : 'resting',
      question: open && { id: open.id, text: open.text, options: open.options, for: open.isForPerson ? 'person' : 'you', until: new Date(untilOf(open, key)!).toISOString() },
      ended, why: last?.error?.text ?? null, used: share === null ? null : Number(share.toFixed(4)), branch,
    };
  }

  // ---- What a key may use

  const ofKey = (key: ApiKey) => [...mine].flatMap(([chatId, { keyId }]) => (keyId === key.id ? [chatId] : []));
  /** Of the last seven days, and with their helpers. */
  function share(key: ApiKey): number {
    const those = ofKey(key).filter((chatId) => (store.chats.get(chatId)?.changedAt ?? 0) > clock.now() - week);
    return those.length === 0 ? 0 : (spentBy(new Set(those.flatMap((chatId) => [...store.scheduleRuns.family(chatId)])), clock.now() - week).share ?? 0);
  }

  const parentOf = (chatId: string) => (mine.has(chatId) ? chatId : store.helpers.get(chatId)?.parentChatId ?? '');

  /** To be called with every event of a chat, after it is in the rows. */
  function heard(chatId: string, event: AgentEvent): void {
    if ((event.type !== 'used' && event.type !== 'limits') || isClosed) return;
    const key = keys.get(mine.get(parentOf(chatId))?.keyId ?? '');
    if (key) holdToBudget(key);
  }

  function holdToBudget(key: ApiKey): void {
    if (key.budget === null) return;
    goals.shareOut(key);
    if (goals.used(key) >= key.budget) for (const one of ofKey(key).filter(isAtWork)) void end(one, key.name, (say) => say('key.chatSpent', { key: key.name }));
  }

  function watchTime(chatId: string): void {
    const key = keys.get(mine.get(chatId)!.keyId);
    const open = askIn(store, chatId);
    const known = late.get(chatId);
    if (known?.id === open?.id) return;
    known?.callOff();
    late.delete(chatId);
    if (!open || !key) return;
    late.set(chatId, { id: open.id, callOff: clock.at(untilOf(open, key)!, () => {
      if (!isClosed && askIn(store, chatId)?.id === open.id) void end(chatId, key.name, (say) => say('key.chatLate', { count: key.waitMinutes }));
    }) });
  }

  async function end(chatId: string, by: string, why: (say: Say) => string): Promise<void> {
    try {
      await act({ type: 'stop', chatId }, by);
      say(chatId, 'warning', why(wordsIn(language())));
    } catch (error) {
      console.error(`Chat ${chatId} of a key could not be stopped:`, error);
    }
  }

  // ---- Beginning

  function repeated(key: ApiKey, sent: unknown, repeatKey: string | null): string | null {
    const [chatId, its] = (repeatKey !== null && [...mine].find(([, one]) => one.keyId === key.id && one.repeatKey === repeatKey)) || [];
    if (!chatId || !its) return null;
    if (!isDeepStrictEqual(its.sent, sent)) throw new Refusal(422, 'other-wish', 'This Idempotency-Key was sent before with another chat.');
    return chatId;
  }
  const begun = async (chatId: string) => (await beginning.get(chatId), chatId);

  async function begin(key: ApiKey, given: unknown, repeatKey: string | null): Promise<string> {
    const sent = check(ChatWishSchema, given);
    const known = repeated(key, sent, repeatKey);
    if (known) return begun(known);
    const place = goals.placeFor(key, sent);
    goals.checkRoom(key);
    const agent = await goals.agentFor(key, sent, 'projectId' in place ? place.projectId : null);
    const isOver = () => {
      if (keys.life(key.id).aborted) throw new Refusal(401, 'key-over', 'This key was taken back.');
    };
    // Time has passed: from here to the row nothing waits.
    isOver();
    const meanwhile = repeated(key, sent, repeatKey);
    if (meanwhile) return begun(meanwhile);
    goals.checkRoom(key);
    const chatId = newId();
    const its: Row = { keyId: key.id, repeatKey, sent };
    mine.set(chatId, its);
    store.settings.set(chatId, row, its);
    const work = (async () => {
      const projectId = 'projectId' in place ? place.projectId : await goals.fetched(place.repository);
      const from = await goals.refOf(projectId, sent.branch);
      isOver();
      await act({ type: 'chat-begin', chatId, projectId, ...agent, message: { id: newId(), text: asWords(sent.text), files: [] }, ownFolder: true, from }, key.name);
      say(chatId, 'info', wordsIn(language())('key.chatBegun', { key: key.name }));
      // Taken back while it began.
      if (keys.life(key.id).aborted) await end(chatId, key.name, (say) => say('key.chatTaken', { key: key.name }));
    })().catch((error) => {
      if (!store.chats.get(chatId) && !isClosed) {
        mine.delete(chatId);
        store.settings.set(chatId, row, null);
      }
      throw error;
    }).finally(() => beginning.delete(chatId));
    beginning.set(chatId, work);
    await work;
    return chatId;
  }

  const off = store.onChange(({ chats }) => {
    if (isClosed || mine.size === 0) return;
    for (const chatId of chats) {
      if (!mine.has(chatId)) continue;
      if (store.chats.get(chatId)) watchTime(chatId);
      else if (!beginning.has(chatId)) mine.delete(chatId);
    }
  });

  function opened(key: ApiKey, chatId: string, questionId: string | undefined): Open {
    own(key, chatId);
    const open = askIn(store, chatId);
    if (!open) throw new Refusal(409, 'asks-nothing', 'This chat asks nothing.');
    if (questionId !== undefined && questionId !== open.id) throw new Refusal(409, 'other-question', 'This question is over. The chat asks another one now.');
    if (open.isForPerson) throw new Refusal(409, 'not-yours', 'Only the person can answer this, in CinderTrack itself.');
    return open;
  }

  const numberOf = ({ epoch, seq }: Cursor) => `${epoch}-${seq}`;

  return {
    begin,
    own,
    /** The key that began this chat; null: none did. */
    keyIdOf: (chatId: string): string | null => RowSchema.safeParse(store.settings.get(chatId, row)).data?.keyId ?? null,
    view,
    share,
    heard,
    atWork: (key: ApiKey): number => ofKey(key).filter(isAtWork).length,
    /** One more message: it begins the next turn, or waits for the end of this one. Twice with the same `repeatKey` it is one. */
    async send(key: ApiKey, chatId: string, text: string, repeatKey: string | null): Promise<void> {
      const { repository } = ChatWishSchema.parse(own(key, chatId).sent);
      goals.checkRoom(key, isAtWork(chatId));
      const bar = goals.barTo(key, repository === undefined ? { projectId: store.chats.get(chatId)!.projectId } : { repository }, chatId);
      if (bar) throw bar;
      const id = repeatKey === null ? newId() : createHash('sha256').update(JSON.stringify([key.id, chatId, repeatKey])).digest('hex').slice(0, 24);
      await act({ type: 'send', chatId, message: { id, text: asWords(text), files: [] } }, key.name);
    },
    async answer(key: ApiKey, chatId: string, text: string, questionId?: string): Promise<void> {
      await act(opened(key, chatId, questionId).act(text), key.name);
    },
    async stop(key: ApiKey, chatId: string): Promise<void> {
      own(key, chatId);
      await act({ type: 'stop', chatId }, key.name);
    },
    cursorIn(given: unknown): Cursor | null {
      const [, epoch, seq] = /^(\d{1,9})-(\d{1,12})$/.exec(String(given ?? '')) ?? [];
      return epoch ? { epoch: Number(epoch), seq: Number(seq) } : null;
    },
    isToldAll(key: ApiKey, chatId: string, from: Cursor | null): boolean {
      own(key, chatId);
      const { epoch, seq } = store.chats.get(chatId)!;
      return from?.epoch === epoch && from.seq === seq && view(key, chatId).state === 'resting';
    },
    /** What its agent wrote since `from`, and then what it writes and how the chat stands, until it rests. Null: nothing for a while. */
    async *follow(key: ApiKey, chatId: string, from: Cursor | null, gone: AbortSignal): AsyncGenerator<ChatEvent | null> {
      let cursor = from ?? { epoch: 0, seq: 0 };
      let shown = '';
      const hearRows = (tell: () => void) => store.onChange(({ chats, rows }) => (chats.includes(chatId) || rows.some((one) => one.chatId === chatId)) && tell());
      while (!gone.aborted && store.chats.get(chatId)) {
        const { heard, done } = goals.news(chatId, gone, hearRows);
        try {
          const now = view(key, chatId);
          const news = store.rowsSince(chatId, cursor);
          cursor = news.cursor;
          const events: ChatEvent[] = news.items.flatMap((item) => (item.kind === 'words' && item.body.who === 'agent' && !item.parent && item.body.text ? [{ id: null, event: 'words' as const, body: { id: item.itemId, text: item.body.text } }] : []));
          const said = JSON.stringify(now);
          if (said !== shown) events.push({ id: null, event: 'chat', body: now });
          shown = said;
          // Only with the last of them all are told: who breaks off before gets them again.
          if (events.length > 0) events.at(-1)!.id = numberOf(cursor);
          yield* events;
          if (now.state === 'resting') return;
          if (events.length === 0) yield null;
          await heard;
        } finally {
          done();
        }
      }
    },
    /** What waits for an answer has the new time of its key, and what is at work its new budget. */
    keyChanged(key: ApiKey): void {
      holdToBudget(key);
      for (const chatId of ofKey(key)) {
        late.get(chatId)?.callOff();
        late.delete(chatId);
        watchTime(chatId);
      }
    },
    /** After a key was taken back. */
    async stopThoseOf(key: ApiKey): Promise<void> {
      await Promise.all(ofKey(key).filter((chatId) => store.chats.get(chatId) && isAtWork(chatId)).map((chatId) => end(chatId, key.name, (say) => say('key.chatTaken', { key: key.name }))));
    },
    /** Goes on with what the last core has left. A chat it was only about to begin is not there: whoever asked asks again. */
    start(): void {
      if (isClosed) return;
      for (const { scope, value } of store.settings.ofName(row)) {
        const its = RowSchema.safeParse(value).data;
        if (!its || !store.chats.get(scope)) store.settings.set(scope, row, null);
        else mine.set(scope, its), watchTime(scope);
      }
    },
    close(): void {
      isClosed = true;
      off();
      for (const { callOff } of late.values()) callOff();
    },
  };
}
