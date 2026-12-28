import { z } from 'zod';
import type { GoalLine } from '../../protocol/goals.ts';
import type { Item } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import type { Screen } from '../ws.ts';

const second = 1000;
const minute = 60 * second;
/** An end is believed only after this: a queued message may begin the next turn at once. */
const moment = 1.5 * second;
const forAnswers = 20 * second;
const forNews = 2 * minute;
/** Untouched for longer, a page counts as left. A long answer takes some minutes to read, and who is wrongly thought there is only rung a little later. */
export const inUseFor = 5 * minute;
const muchTooLate = 30 * second;
const mostAlone = 3;

/** Something a person should hear of. It is looked at when it is `due`, and rings, waits on or is dropped. */
export const MatterSchema = z.object({
  /** The event itself: the same one never rings twice. */
  key: z.string(),
  /** The newest of these takes the place of those before it, also on the phone. */
  tag: z.string(),
  kind: z.enum(['asks', 'ready', 'failed', 'limit', 'done']),
  /** For a goal, the chat that leads it. */
  chatId: z.string(),
  goalId: z.string().nullable(),
  /** What is asked: `question`, `plan`, or the kind of the act a permission is for. Never the command: it can hold a password. */
  about: z.string().nullable(),
  /** The name of a tool that is of no known kind. */
  tool: z.string().nullable(),
  at: z.number(),
  due: z.number(),
  /** Somebody was at a screen when it came. */
  waits: z.boolean(),
  /** A look came much too late once already. */
  again: z.boolean(),
  wasUnread: z.boolean(),
  sleepsUntil: z.number().nullable(),
});
export type Matter = z.infer<typeof MatterSchema>;

export interface World {
  chat: ChatLine | null;
  goal: GoalLine | null;
  screens: Screen[];
  /** The person wants to hear nothing of this chat, or of the one it helps. */
  isMuted?: boolean;
}

const matter = (from: Pick<Matter, 'key' | 'tag' | 'kind' | 'chatId' | 'at'> & Partial<Matter>): Matter => ({
  goalId: null, about: null, tool: null, due: from.at + moment, waits: false, again: false, wasUnread: false, sleepsUntil: null, ...from,
});

/** What one change of a chat has in it for a person. `rows` are the rows that changed. `isFar`: they are on another machine, and only the line tells. */
export function newsOf({ was, now, rows: changed, wantsDone, at, isFar = false }: { was: ChatLine | undefined; now: ChatLine; rows: Item[]; wantsDone: boolean; at: number; isFar?: boolean }): Matter[] {
  if (now.parentChatId && now.helper?.state !== 'ended') return helperNews(was, now, changed, at);
  // What became of a helper its parent hears. What comes after that end is between the person and this chat, as in any other.
  const rows = now.helper ? changed.filter((row) => row.at > now.helper!.endedAt!) : changed;
  const { id: chatId, sleepsUntil } = now;
  const found: Matter[] = [];
  let endedOtherwise = false;
  let done = false;
  for (const row of rows) {
    if (row.kind === 'ask' && row.body.state === 'open') {
      const { ask, askId } = row.body;
      const about = ask.kind === 'permission' ? ask.act.kind : ask.kind;
      const tool = ask.kind === 'permission' && ask.act.kind === 'other' ? ask.act.name : null;
      found.push(matter({ key: `ask:${chatId}:${askId}`, tag: `asks-${chatId}`, kind: 'asks', chatId, about, tool, at, sleepsUntil }));
    }
    if (row.kind !== 'turn' || row.body.endedAt === null) continue;
    if (row.body.how === 'done') done = true;
    else endedOtherwise = true;
    // The rows of a branch bring the failures of the old chat along: those are older than the branch.
    const isNew = was && row.body.endedAt >= was.changedAt;
    if ((row.body.how === 'failed' || row.body.how === 'lost') && isNew) {
      const kind = row.body.error?.code === 'limit' ? 'limit' : 'failed';
      found.push(matter({ key: `turn:${chatId}:${row.itemId}`, tag: `end-${chatId}`, kind, chatId, at, sleepsUntil }));
    }
  }
  if (isFar && was && was.state !== now.state) {
    const of = `${chatId}:${now.cursor.epoch}:${now.cursor.seq}`;
    if (now.state === 'asking') found.push(matter({ key: `ask:${of}`, tag: `asks-${chatId}`, kind: 'asks', chatId, at, sleepsUntil }));
    if (now.state === 'lost') found.push(matter({ key: `turn:${of}`, tag: `end-${chatId}`, kind: 'failed', chatId, at, sleepsUntil }));
    done = now.state === 'resting';
  }
  const isOver = now.state === 'resting' && now.background.length === 0 && (done || (was && was.background.length > 0));
  if (wantsDone && isOver && !endedOtherwise) {
    found.push(matter({ key: `done:${chatId}:${now.cursor.epoch}:${now.cursor.seq}`, tag: `end-${chatId}`, kind: 'done', chatId, at, sleepsUntil }));
  }
  return found;
}

/** A helper only rings for what no agent may answer, or did not. That is not always in a row that changed: a question can go on to the person. */
function helperNews(was: ChatLine | undefined, now: ChatLine, rows: Item[], at: number): Matter[] {
  if (now.helper?.asks !== 'person') return [];
  const row = rows.findLast((one) => one.kind === 'ask' && one.body.state === 'open');
  if (!row && was?.helper?.asks === 'person') return [];
  const { id: chatId, sleepsUntil } = now;
  const ask = row?.kind === 'ask' ? row.body.ask : null;
  const about = ask?.kind === 'permission' ? ask.act.kind : (ask?.kind ?? 'question');
  const tool = ask?.kind === 'permission' && ask.act.kind === 'other' ? ask.act.name : null;
  const key = row?.kind === 'ask' ? row.body.askId : `helper:${now.cursor.seq}`;
  return [matter({ key: `ask:${chatId}:${key}`, tag: `asks-${chatId}`, kind: 'asks', chatId, about, tool, at, sleepsUntil })];
}

export function goalNews(was: GoalLine | undefined, now: GoalLine, at: number): Matter[] {
  if (was?.state === now.state || (now.state !== 'needs-you' && now.state !== 'ready')) return [];
  const kind = now.state === 'ready' ? 'ready' : 'asks';
  return [matter({ key: `goal:${now.id}:${now.state}:${now.changedAt}`, tag: `goal-${now.id}`, kind, chatId: now.leadChatId, goalId: now.id, at })];
}

type Next = { do: 'ring' | 'drop' } | { do: 'wait'; matter: Matter };

export function look(it: Matter, { chat, goal, screens, isMuted }: World, now: number): Next {
  if (isMuted) return { do: 'drop' };
  const wait = (time: number, more: Partial<Matter> = {}): Next => ({ do: 'wait', matter: { ...it, ...more, due: now + time } });
  const asks = it.kind === 'asks';

  if (it.goalId ? goal?.state !== (asks ? 'needs-you' : 'ready') : !chat || chat.archivedAt !== null) return { do: 'drop' };
  if (asks && !it.goalId && chat?.state !== 'asking') return { do: 'drop' };
  // News ends a sleep that was there; one that came later is the person's answer to it.
  if (chat?.sleepsUntil && chat.sleepsUntil > now && chat.sleepsUntil !== it.sleepsUntil) return { do: 'drop' };
  const goesOn = chat?.state === 'working' || chat?.state === 'asking';
  if (!asks && !it.goalId && !it.waits && goesOn) return { do: 'drop' };

  // It lands by itself, or was pressed and waits its turn or for its agent's commit: what comes of that is told, not that it was ready.
  if (it.kind === 'ready' && (goal?.landsAt !== undefined || goal?.waitsToLand !== undefined || goal?.commitsFirst)) return wait(Math.max(0, (goal.landsAt ?? 0) - now) + forAnswers);
  // The computer slept or the core was away: what is known of the screens is as old as that.
  if (now - it.due > muchTooLate && !it.again) return wait(forAnswers, { again: true });

  const inUse = screens.filter((screen) => screen.visible && now - screen.touchedAt <= inUseFor);
  if (!it.waits) {
    if (inUse.length === 0) return { do: 'ring' };
    return wait(asks ? forAnswers : forNews, { waits: true, wasUnread: chat?.unread ?? false });
  }
  const before = inUse.filter((screen) => screen.chatId === it.chatId);
  // Seen is not answered.
  if (asks) return before.length > 0 ? wait(forAnswers) : { do: 'ring' };
  if (it.wasUnread && !chat?.unread) return { do: 'drop' };
  // It stands on a screen, but whoever touched that last may have left before the news came.
  if (before.some((screen) => screen.touchedAt > it.at)) return { do: 'drop' };
  return before.length > 0 ? wait(forAnswers) : { do: 'ring' };
}

/** Which matters ring together, given when the last rings were. `later`: not now, but then. */
export function gather(due: Matter[], rang: number[], now: number): { rings: Matter[][]; later: number | null } {
  const lately = rang.filter((time) => now - time < minute);
  if (due.length + lately.length <= mostAlone) return { rings: due.map((one) => [one]), later: null };
  if (lately.length >= mostAlone) return { rings: [], later: Math.min(...lately) + minute };
  return { rings: [due], later: null };
}
