import { z } from 'zod';
import { machineOf } from '../../protocol/machines.ts';
import type { SettingsAnswer } from '../../protocol/services.ts';
import { answerNow } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { tell } from '../list/way-back.ts';
import { t } from '../words/words.ts';
import { go, placeNow, type Place } from './place.ts';

/** The pages of the panel are one kind of place, whatever pages there are. */
type FilePlace = Place extends infer One ? (One extends { view: infer View } ? ('files' extends View ? One : never) : never) : never;

/** On the computer that has this project: only there a program can be opened for whoever sits before it. */
export const isOnComputer = (projectId: string) => machineOf(projectId) === null && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/** Where a link to a file leads: into the program the person chose, or into our own page. */
export async function openFile(place: FilePlace): Promise<void> {
  const chosen = (answerNow('/api/settings') as SettingsAnswer | null)?.values.openIn;
  const chat = here().store.chat(place.chatId);
  // In the page of the files a file opens beside its list, whatever was chosen.
  if (!chosen || !place.path || !chat || !isOnComputer(chat.projectId) || placeNow().view === 'files') return go(place);
  const [, path, line] = /^(.*?)(?::(\d+))?$/s.exec(place.path)!;
  try {
    await ask(z.unknown(), `/api/projects/${encodeURIComponent(chat.projectId)}/files/open-in?${new URLSearchParams({ chat: chat.id })}`, { method: 'POST', body: { path, ...(line && { line: Number(line) }) } });
  } catch (error) {
    // The file is still what was wanted.
    go(place);
    tell(() => t('list.notOpened', { why: (error as Error).message }));
  }
}
