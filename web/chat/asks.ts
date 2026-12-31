import { useState, useSyncExternalStore } from 'react';

import type { Answer, Ask } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { here } from '../live/here.ts';
import type { ChatView } from '../live/store.ts';
import { useWatch } from '../live/use-store.ts';
import { facts, t, withMore, type WordKey } from '../words/words.ts';

export type AskRow = ItemOf<'ask'>;
const none: AskRow[] = [];
/** The questions of a chat by its rows, as the same list as long as none of them changed: rows grow with every word of an answer. */
const lists = new Map<string, AskRow[]>();
/** Which view was read already. Weak: a view holds all rows of its chat, and the store lets go of it. */
const read = new WeakMap<ChatView, AskRow[]>();

function asksOf(chatId: string): AskRow[] {
  const view = here().store.view(chatId);
  const there = read.get(view);
  if (there) return there;
  const known = lists.get(chatId);
  const asks = view.rows.filter((row): row is AskRow => row.kind === 'ask');
  const isSame = known?.length === asks.length && known.every((one, at) => one === asks[at]);
  const next = isSame ? known : asks.length > 0 ? asks : none;
  lists.set(chatId, next);
  read.set(view, next);
  return next;
}

export function useAsks(chatId: string, isShown = true): AskRow[] {
  const { store } = here();
  useWatch(chatId, isShown);
  return useSyncExternalStore(store.subscribe, () => asksOf(chatId));
}
/** The longest waiting first. */
export const openOf = (asks: AskRow[]): AskRow[] => asks.filter(({ body }) => body.state === 'open').sort((a, b) => a.at - b.at || a.firstSeq - b.firstSeq);

const storedAs = 'cindertrack.unsent.';
/** Nobody comes back to a half answer after this. One that was given from elsewhere, while no page was open, leaves its half behind too. */
const keptFor = 30 * 86_400_000;
let isSwept = false;
function sweep(): void {
  if (isSwept) return;
  isSwept = true;
  for (const name of Object.keys(localStorage)) {
    if (name.startsWith(storedAs) && Date.now() - JSON.parse(localStorage.getItem(name)!).at > keptFor) localStorage.removeItem(name);
  }
}
const readUnsent = <T,>(name: string, first: T): T => {
  try {
    sweep();
    return JSON.parse(localStorage.getItem(storedAs + name) ?? 'null')?.value ?? first;
  } catch {
    return first;
  }
};
export function forgetUnsent(name: string): void {
  try {
    localStorage.removeItem(storedAs + name);
  } catch {
    // Then there is none.
  }
}

/** Half an answer, as long as its question waits: it outlives the page, as every draft does. Never for a secret. */
export function useUnsent<T>(name: string, first: T): [T, (next: T) => void] {
  const [value, setValue] = useState(() => readUnsent(name, first));
  return [value, (next) => {
    setValue(next);
    try {
      localStorage.setItem(storedAs + name, JSON.stringify({ at: Date.now(), value: next }));
    } catch {
      // Then it lives as long as this card.
    }
  }];
}
/** What only this window knows, also after it was loaded anew. */
export function useOfWindow(name: string): [string, (next: string) => void] {
  const [value, setValue] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(storedAs + name) ?? '""');
    } catch {
      return '';
    }
  });
  return [value, (next) => {
    setValue(next);
    try {
      sessionStorage.setItem(storedAs + name, JSON.stringify(next));
    } catch {
      // Then it lives as long as this box.
    }
  }];
}
/** The words to an agent that stand in a question which was closed from elsewhere. */
export const unsentWords = (name: string): string => {
  const left = readUnsent<{ words?: string } | null>(name, null);
  return left?.words?.trim() ?? '';
};

const guard = 400;
let answeredAt = -Infinity;
/** A second tap of the same finger must not answer the question that has just taken this place. */
export const mayAnswer = (): boolean => performance.now() - answeredAt >= guard;
export const noteAnswer = (): void => void (answeredAt = performance.now());
/** Answered on this page: what stands in their fields was sent and does not come back. */
export const mine = new Set<string>();
export function forgetAnswered(): void {
  answeredAt = -Infinity;
  mine.clear();
}

/** Each question with its answer; null: it has none. */
export function repliesTo(ask: Extract<Ask, { kind: 'question' }>, answer: Answer | null): { question: string; reply: string | null }[] {
  return ask.questions.map(({ id, text, options, secret }) => {
    const reply = answer?.kind === 'replies' ? answer.replies[id] : undefined;
    const labels = reply?.options.map((chosen) => options.find((option) => option.id === chosen)?.label ?? chosen) ?? [];
    return { question: text, reply: reply ? (secret ? '•••' : facts(...labels, reply.text)) || null : null };
  });
}

/** What was answered, in a few words. */
/** Whether the person said no, or nothing: a permission or a plan refused, a form closed, a question skipped. */
export function isRefusal(ask: Ask, answer: Answer | null): boolean {
  if (!answer) return false;
  if (answer.kind === 'plan') return !answer.agreed;
  if (answer.kind === 'form') return !answer.sent;
  if (answer.kind === 'choice') return ask.kind !== 'permission' || !ask.choices.find(({ id }) => id === answer.choiceId)?.allows;
  return ask.kind === 'question' && repliesTo(ask, answer).every(({ reply }) => !reply);
}

export function answerInWords(ask: Ask, answer: Answer | null): string {
  if (!answer) return t('ask.did.answered', { what: '' }).replace(/[:\s]+$/, '');
  const noted = (key: WordKey, note?: string) => (note ? withMore(t(key), note) : t(key));
  if (answer.kind === 'plan') return noted(answer.agreed ? 'ask.did.agreed' : 'ask.did.sentBack', answer.note);
  if (answer.kind === 'form') return t(answer.sent ? 'ask.did.filled' : 'ask.did.closed');
  if (answer.kind === 'choice') {
    const choice = ask.kind === 'permission' ? ask.choices.find(({ id }) => id === answer.choiceId) : undefined;
    if (choice && choice.lasts !== 'once') return t(choice.allows ? 'ask.did.always' : 'ask.did.never');
    return noted(choice?.allows ? 'ask.did.allowed' : 'ask.did.refused', answer.note);
  }
  const said = ask.kind === 'question' ? facts(...repliesTo(ask, answer).map(({ reply }) => reply)) : '';
  return said ? t('ask.did.answered', { what: said }) : t('ask.did.skipped');
}
