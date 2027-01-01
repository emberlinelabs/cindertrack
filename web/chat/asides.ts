import { useCallback, useMemo } from 'react';
import { z } from 'zod';

import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { AsideSchema, AsidesSchema, type Aside } from '../../protocol/services.ts';
import { keep, keptNow, useKept } from '../frame/kept.ts';
import { answersChanged, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import type { Refused } from '../live/connection.ts';
import { draftOf, isEmpty, putAhead, writeDraft } from './draft.ts';

const none: Aside[] = [];
/** Drafts put aside in this project, newest first; the same on every device. */
export const useAsides = (projectId: string): Aside[] => useAnswer(AsidesSchema, `/api/asides?${new URLSearchParams({ project: projectId })}`).value?.asides ?? none;

/** The box is emptied only once the core has the draft, and only of what was put aside. */
export async function putAside(name: string, projectId: string): Promise<void> {
  const { text, files } = draftOf(name);
  if (isEmpty({ text, files })) return;
  await ask(z.unknown(), '/api/asides', { method: 'POST', body: { projectId, text, files } });
  // Another machine tells its news to itself only.
  answersChanged(['asides']);
  takeOut(name, { text, files });
}
export function takeOut(name: string, { text, files }: Pick<Aside, 'text' | 'files'>): void {
  const gone = new Set(files.map(({ path }) => path));
  writeDraft(name, (now) => ({ ...now, text: now.text.startsWith(text) ? now.text.slice(text.length).trimStart() : now.text, files: now.files.filter(({ path }) => !gone.has(path)) }));
}
/** First into the box, then out of the core's list: where the line or the page goes in between it stands twice, and never nowhere. */
export async function takeUp(name: string, { id, text, files }: Aside): Promise<void> {
  putAhead(name, { text, files });
  try {
    await ask(AsideSchema, `/api/asides/${id}/take`, { method: 'POST', body: {} });
  } catch (error) {
    // Only a "no" says for sure that it was not ours to take.
    if ((error as Partial<Refused>).code !== 'not-found') return;
    takeOut(name, { text, files });
    throw error;
  } finally {
    answersChanged(['asides']);
  }
}

/** A small chat beside a chat (`aside.tsx`). What is written in its field is the draft `besideBox(…)`. */
export interface KeptAside {
  /** Words of the chat the next question is about. */
  about: string;
  /** The branch that answers. It is there from the first question on. */
  chatId: string;
  /** The last question that went to it; null before the first. */
  asked: { id: string; text: string } | null;
  /** One that is on its way to the core. Its words stay in the field until it is there: a page that ends meanwhile loses neither. */
  going?: { id: string; text: string } | null | undefined;
  /** Just called for: the field takes the focus, once. */
  isCalled?: boolean | undefined;
}
export const besideBox = (chatId: string): string => `aside:${chatId}`;
const storedAs = (chatId: string) => `cindertrack.aside.${chatId}`;
function stored(chatId: string): KeptAside | null {
  try {
    return JSON.parse(localStorage.getItem(storedAs(chatId)) ?? 'null') as KeptAside | null;
  } catch {
    return null;
  }
}
/** The small chat beside a chat, if one is open. It stays when the chat is left, and when the page is loaded anew. */
export function useAside(chatId: string): [KeptAside | null, (next: KeptAside | null) => void] {
  const first = useMemo(() => stored(chatId), [chatId]);
  const [kept] = useKept<KeptAside | null>(`aside:${chatId}`, first);
  return [kept, useCallback((next: KeptAside | null) => keepAside(chatId, next), [chatId])];
}
/** As it is now, for what comes back later than it was drawn. */
export const asideNow = (chatId: string): KeptAside | null => keptNow(`aside:${chatId}`, null) ?? stored(chatId);
export function keepAside(chatId: string, next: KeptAside | null): void {
  keep(`aside:${chatId}`, next);
  try {
    if (next) localStorage.setItem(storedAs(chatId), JSON.stringify(next));
    else localStorage.removeItem(storedAs(chatId));
  } catch {
    // Full or forbidden: then it holds as long as the page.
  }
}
/** Opens it, or goes on in the one that is open. `about`: words of the chat to ask about. */
export function useAskBeside(chatId: string): (about?: string) => void {
  const [kept, keep] = useAside(chatId);
  return (about = '') => keep({ chatId: idBeside(chatId, newId()), asked: null, ...kept, about: about || (kept?.about ?? ''), isCalled: true });
}
