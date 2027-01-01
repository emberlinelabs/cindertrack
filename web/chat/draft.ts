import { useEffect, useSyncExternalStore } from 'react';

import type { AgentOptions } from '../../protocol/commands.ts';
import type { Attachment } from '../../protocol/events.ts';
import type { Level } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import { replyIn, withReply, type Reply } from '../../protocol/reply.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import type { Workflow } from '../../protocol/workflows.ts';
import { tell } from '../list/way-back.ts';
import { act } from '../live/act.ts';
import { Refused } from '../live/connection.ts';
import { here } from '../live/here.ts';
import { useLineState } from '../live/use-store.ts';

export interface Draft {
  text: string;
  files: Attachment[];
  /** Who is to get the first words of a chat, where the person has said so. It lives as long as they do. */
  choice?: { adapter: string; options: Partial<AgentOptions> } | undefined;
  /** How much checking its goals get, chosen for this chat alone. It lives as long as `choice`. */
  level?: Exclude<Level, 'own'> | undefined;
  /** One of the person's own workflows in its place, by its id, or a whole one for this chat alone. */
  workflow?: string | Workflow | undefined;
  /** Sent, it becomes a goal. In a chat that has begun this stays in this browser: the core keeps the words alone. */
  goal?: true | undefined;
  /** Sent, it begins the next round of this goal, which is done. It stays here too, and never stands beside `goal`. */
  again?: { goalId: string; round: number } | undefined;
  /** What it answers. To the core it goes as a part of the words, so it comes to every device with them. */
  reply?: Reply | undefined;
}
interface Kept extends Draft {
  /** The core has not said that it has this. Until then it stands in this browser too, and the core's own copy does not count. */
  isAhead: boolean;
  /** What the core's list still showed when it had taken this one: older, and not to come back. */
  passed?: ChatLine['draft'];
  /** The time of the core's copy it was written over, the page that wrote it, and when: by these the core knows whether another device wrote since. */
  over?: number | null;
  by?: string;
  at?: number;
}

const empty: Kept = { text: '', files: [], isAhead: false };
const thisPage = newId();
const storedAs = 'cindertrack.draft.';
const pause = 400;

/** Drafts by the id of their chat. The core knows nothing of others: `new:<project>` is a chat that has not begun, `ask:<chat>/<ask>` what goes with an answer. */
const drafts = new Map<string, Kept>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const isLocal = (name: string): boolean => name.includes(':');
export const isEmpty = ({ text, files }: Draft): boolean => text.trim() === '' && files.length === 0;

function keep(name: string, next: Kept): void {
  drafts.set(name, next);
  try {
    if ((next.isAhead || isMore(next)) && !(isLocal(name) && isEmpty(next) && typeof next.workflow !== 'object')) localStorage.setItem(storedAs + name, JSON.stringify({ text: next.text, files: next.files, choice: next.choice, level: next.level, workflow: next.workflow, goal: next.goal, again: next.again, reply: next.reply, isAhead: next.isAhead, over: next.over, by: next.by, at: next.at }));
    else localStorage.removeItem(storedAs + name);
  } catch {
    // Full or forbidden: then it lives as long as the page, and in the core a moment later.
  }
  for (const listener of listeners) listener();
}

function load(name: string): Kept {
  try {
    const stored = localStorage.getItem(storedAs + name);
    if (stored) return { isAhead: true, ...JSON.parse(stored) };
  } catch {
    // Nothing that can be read.
  }
  return empty;
}

function kept(name: string): Kept {
  const known = drafts.get(name) ?? load(name);
  drafts.set(name, known);
  return known;
}
export const draftOf = (name: string): Draft => kept(name);

/** What the words of this draft become, and what they answer. */
export const goalOf = ({ goal, again, reply }: Draft): Pick<Draft, 'goal' | 'again' | 'reply'> => ({ goal, again, reply });
/** Whether there is such a thing. */
export const isMore = ({ goal, again, reply }: Draft): boolean => goal !== undefined || again !== undefined || reply !== undefined;
/** Words that come from the core, or back from it, with what they answer apart. */
const apart = <D extends Pick<Draft, 'text' | 'files'>>(told: D): D & Pick<Draft, 'reply'> => {
  const its = replyIn(told.text);
  return its ? { ...told, text: its.words, reply: its.reply } : told;
};
/** A draft as it is sent, or kept by the core. A command would be none behind another word. */
export const toldFor = (draft: Draft): string => (draft.reply && !isEmpty(draft) && !draft.text.startsWith('/') ? withReply(draft.reply, draft.text) : draft.text);
/** The core's copy in the place of ours. What the words become is known to this browser alone: it holds until they were sent or taken away elsewhere. */
const overMine = (told: ChatLine['draft'], mine: Kept): Kept => ({ ...((told || isEmpty(mine)) && goalOf(mine)), ...(told ? { reply: told.text === toldFor(mine) ? mine.reply : undefined, ...apart({ text: told.text, files: told.files }) } : { text: '', files: [] }), isAhead: false });

/** What a change begins from: the core's copy, where it is the newer one and no box was open to take it. */
function newest(name: string): Kept {
  const mine = kept(name);
  if (mine.isAhead || isLocal(name)) return mine;
  const told = here().store.chat(name)?.draft;
  const from = { over: told?.at ?? null, by: thisPage };
  return told === undefined || told === mine.passed ? { ...mine, ...from } : { ...overMine(told, mine), ...from };
}

/** Every change goes through here, wherever the person is by now: an upload that ends late still finds its own chat. */
export function writeDraft(name: string, change: (now: Draft) => Draft): void {
  const before = newest(name);
  const { text, files, choice, level, workflow, goal, again, reply } = change(before);
  keep(name, { text, files, choice, level, workflow, goal, again, reply, isAhead: true, over: before.over ?? null, by: before.by ?? thisPage, at: Date.now() });
  if (isLocal(name)) return;
  clearTimeout(timers.get(name));
  timers.set(name, setTimeout(() => void tellCore(name), pause));
}
/** Before what is there: a message that comes back is older than what was typed since. */
export function putAhead(name: string, told: Draft): void {
  const back = apart(told);
  writeDraft(name, (now) => ({ ...now, ...goalOf(back.goal || back.again ? back : now), reply: back.reply ?? now.reply, text: [back.text, now.text].filter(Boolean).join('\n\n'), files: [...back.files, ...now.files] }));
}
export const putBehind = (name: string, text: string): void =>
  writeDraft(name, (now) => ({ ...now, text: [now.text, text].filter(Boolean).join('\n\n') }));

async function tellCore(name: string): Promise<void> {
  clearTimeout(timers.get(name));
  timers.delete(name);
  const mine = kept(name);
  // Without a line it waits here, once, and not as one action for each pause in the typing.
  if (!mine.isAhead || here().store.line().is !== 'on') return;
  try {
    const { files, over, by, at } = mine;
    await act({ type: 'draft', chatId: name, text: toldFor(mine), files, ...(by && { by, over: over ?? null, age: Math.max(0, Date.now() - (at ?? 0)) }) });
  } catch (error) {
    // Not taken: it stays in this browser, but where another device wrote since. Then the core has put it aside.
    if (!(error instanceof Refused && error.code === 'older-draft') || drafts.get(name) !== mine) return;
    const told = here().store.chat(name)?.draft;
    keep(name, told ? { ...apart({ text: told.text, files: told.files }), isAhead: false } : empty);
    if (!isEmpty(mine)) tell(() => error.message);
    return;
  }
  if (drafts.get(name) === mine) keep(name, { ...mine, isAhead: false, passed: here().store.chat(name)?.draft });
}

/** Tells the core at once of everything it does not have. */
export function tellAll(): void {
  for (const [name, { isAhead }] of drafts) if (isAhead && !isLocal(name)) void tellCore(name);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useDraft = (name: string): Draft => useSyncExternalStore(subscribe, () => kept(name));
export const useChoice = (name: string): Draft['choice'] => useSyncExternalStore(subscribe, () => kept(name).choice);
export const useLevel = (name: string): Draft['level'] => useSyncExternalStore(subscribe, () => kept(name).level);
export const useWorkflow = (name: string): Draft['workflow'] => useSyncExternalStore(subscribe, () => kept(name).workflow);
export const useIsGoal = (name: string): boolean => useSyncExternalStore(subscribe, () => kept(name).goal === true);

/** The core's copy counts when nothing newer stands here: so what was written on the phone is on the desktop. */
export function useCoreDraft(chat: ChatLine | undefined): void {
  const { is } = useLineState();
  const [id, told] = [chat?.id, chat?.draft];
  useEffect(() => {
    if (id === undefined || told === undefined || kept(id).isAhead || kept(id).passed === told) return;
    keep(id, overMine(told, kept(id)));
  }, [id, told]);
  useEffect(() => {
    if (is === 'on') tellAll();
  }, [is, id]);
  useEffect(() => {
    // A page that is closed has no time to wait for a pause.
    addEventListener('pagehide', tellAll);
    return () => {
      removeEventListener('pagehide', tellAll);
      tellAll();
    };
  }, [id]);
}

export function forgetDrafts(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  drafts.clear();
}
