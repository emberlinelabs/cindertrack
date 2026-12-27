import { z } from 'zod';

import { AsideSchema, AsidesSchema, type Aside } from '../../protocol/services.ts';
import { useKept } from '../frame/kept.ts';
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
function takeOut(name: string, { text, files }: Pick<Aside, 'text' | 'files'>): void {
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

/** A question asked beside a chat (`aside.tsx`). */
export interface KeptAside {
  /** Words of the chat it is about. */
  about: string;
  question: string;
  /** The branch that answers; null until it was asked. */
  chatId: string | null;
}
/** The question beside a chat, if one is open. It stays when the chat is left. */
export const useAside = (chatId: string) => useKept<KeptAside | null>(`aside:${chatId}`, null);
