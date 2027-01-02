import { z } from 'zod';
import { machineOf } from '../../protocol/machines.ts';
import type { SettingsAnswer } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { answerNow } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { tell } from '../list/way-back.ts';
import { t } from '../words/words.ts';
import { desktop } from './desktop.ts';
import { go, placeNow, type Place } from './place.ts';

/** The pages of the panel are one kind of place, whatever pages there are. */
type FilePlace = Place extends infer One ? (One extends { view: infer View } ? ('files' extends View ? One : never) : never) : never;

/** On the computer that has this project: only there a program can be opened for whoever sits before it. */
export const isOnComputer = (projectId: string) => machineOf(projectId) === null && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

const settingsNow = () => (answerNow('/api/settings') as SettingsAnswer | null)?.values;
const openThere = (chat: ChatLine, body: { path: string; line?: number; program?: string }) =>
  ask(z.unknown(), `/api/projects/${encodeURIComponent(chat.projectId)}/files/open-in?${new URLSearchParams({ chat: chat.id })}`, { method: 'POST', body });
const tellWhy = (error: unknown) => tell(() => t('list.notOpened', { why: (error as Error).message }));

/** Where a link to a file leads: into the program the person chose, or into our own page. */
export async function openFile(place: FilePlace): Promise<void> {
  const chat = here().store.chat(place.chatId);
  // In the page of the files a file opens beside its list, whatever was chosen.
  if (!settingsNow()?.openIn || !place.path || !chat || !isOnComputer(chat.projectId) || placeNow().view === 'files') return go(place);
  const [, path, line] = /^(.*?)(?::(\d+))?$/s.exec(place.path)!;
  try {
    await openThere(chat, { path: path!, ...(line && { line: Number(line) }) });
  } catch (error) {
    // The file is still what was wanted.
    go(place);
    tellWhy(error);
  }
}

const isLoopback = (host: string) => /^(?:localhost|[\w-]+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(host);
/** An address of the computer the project is on, such as that of a development server: our browser reaches it from every device. Not CinderTrack itself, and not where the person wants the computer's own browser. */
export function isServedHere(address: string, projectId: string): boolean {
  const { hostname, port } = new URL(address);
  if (!isLoopback(hostname) || machineOf(projectId) !== null || (isLoopback(location.hostname) && port === location.port)) return false;
  return settingsNow()?.htmlIn !== 'computer' || !isOnComputer(projectId);
}

/** An address the browser of the computer one sits at can open: one of the web, or of this very computer. Not under a finger, where there is no such computer. */
export function isForOwnBrowser(address: string, projectId: string): boolean {
  if (!/^https?:/.test(address) || !matchMedia('(hover: hover)').matches) return false;
  const { hostname, origin } = new URL(address);
  // The desktop app keeps CinderTrack's own pages in its window.
  return (!isLoopback(hostname) || isOnComputer(projectId)) && !(desktop && origin === location.origin);
}
export const openInOwnBrowser = (address: string) => void window.open(address, '_blank', 'noopener,noreferrer');

/** One of its lines is meant as text. */
export const isPage = (path: string) => /\.html?$/i.test(path);

/** A page among the files, in the browser of this computer. Only where `isOnComputer`. */
export async function openPageOutside(place: FilePlace): Promise<void> {
  const chat = here().store.chat(place.chatId);
  if (chat && place.path) await openThere(chat, { path: place.path, program: 'system' }).catch(tellWhy);
}

/** A pressed link to a file: an HTML page is shown in a browser. Our browser does not reach the files of another computer. */
export async function openLink(place: FilePlace): Promise<void> {
  const chat = here().store.chat(place.chatId);
  if (!chat || !place.path || !isPage(place.path) || machineOf(chat.projectId) !== null) return openFile(place);
  const at = placeNow();
  // From one page to the next in the same browser is no step to walk back here.
  const inApp = () => go({ ...place, view: 'browser' }, { replace: at.view === 'browser' && at.chatId === place.chatId });
  if (settingsNow()?.htmlIn !== 'computer' || !isOnComputer(chat.projectId)) return inApp();
  try {
    await openThere(chat, { path: place.path, program: 'system' });
  } catch (error) {
    inApp();
    tellWhy(error);
  }
}
