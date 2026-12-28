import type { Item } from '../../protocol/items.ts';
import type { Show } from '../../protocol/screen.ts';
import type { ServerFrame } from '../../protocol/wire.ts';
import { here } from '../live/here.ts';
import { drop, lastNote, offer, tell } from '../list/way-back.ts';
import { t } from '../words/words.ts';
import { pageAt, type Width } from './areas.ts';
import { closedOfChat, closeTab, isSame, tabsOfChat, type OpenTab } from './open-tabs.ts';
import { addressOf, go, isTalk, placeNow, talkOf, type Place } from './place.ts';

export type ShowFrame = Extract<ServerFrame, { type: 'show' }>;

/** The address of what an agent shows. There is one for the pages beside the chat and for nothing else (`protocol/screen.ts`). */
export function placeShown(chatId: string, { view, path }: Show): Place {
  if (view === 'surface') return { view, surfaceId: path ?? '' };
  if (view === 'goals') return { view, chatId };
  return { view, chatId, ...(path && view !== 'browser' && { path }) };
}
const tabOf = ({ view, path }: Show): OpenTab | null => (view === 'surface' || view === 'goals' ? null : { view, ...(path && view !== 'browser' && { path }) });

const shutAs = (chatId: string) => `cindertrack.shut ${chatId}`;
/** The person shut the panel of a chat, with whatever stood in it, or opened it again. */
export function shut(chatId: string, isShut = true): void {
  try {
    if (isShut) sessionStorage.setItem(shutAs(chatId), String(Date.now()));
    else sessionStorage.removeItem(shutAs(chatId));
  } catch {
    // Full or forbidden: then something may come up once more, with its way back.
  }
}
function shutAt(chatId: string): number {
  try {
    return Number(sessionStorage.getItem(shutAs(chatId)));
  } catch {
    return 0;
  }
}

/** Somebody has a hand in the panel, if only on the wheel, or left words there that would go with its page. */
function isInUse(): boolean {
  const panel = document.querySelector('.panel:not([hidden])');
  return panel !== null && (panel.matches(':hover') || panel.contains(document.activeElement) || [...panel.querySelectorAll('textarea')].some(({ value }) => value.trim() !== ''));
}

/** The last time the person wrote. What they closed before that they closed for something else. */
const wroteAt = (rows: Item[]): number => rows.findLast((row) => row.kind === 'words' && row.body.who === 'person')?.at ?? 0;

/** Whether it may come up by itself: there is room beside the talk, nobody is at what stands there, and nobody has just closed it. */
export function mayOpen(chatId: string, what: Show, { width, isTwo }: { width: Width; isTwo: boolean }): boolean {
  if (width !== 'wide' || isTwo || isInUse()) return false;
  const tab = tabOf(what);
  const closed = Math.max(shutAt(chatId), (tab && closedOfChat(chatId).find((one) => isSame(one, tab))?.at) ?? 0);
  return closed <= wroteAt(here().store.view(chatId).rows);
}

/** Terminals that nobody pressed for, until they are drawn: they do not take the keys from whoever reads or writes. '': the next one, whichever it is. */
const quiet = new Set<string>();
export const keepQuiet = (shellId: string): void => void quiet.add(shellId);
export function isQuiet(shellId: string): boolean {
  const isAny = quiet.delete('');
  return quiet.delete(shellId) || isAny;
}

/** What agents opened here, and what puts back the page that stood there before. Only that they may close again. */
const opened = new Map<string, () => void>();
/** The last word on that. The ones before it lead back from pages that are gone. */
let note = { id: 0, address: '' };

/** The page the panel was left at. The address does not say it where one has come back to a chat. */
let left: string | null = null;
export const panelStandsAt = (place: Place | null): void => void (left = place && addressOf(place));
const standing = (): string | null => (pageAt(placeNow()) ? addressOf(placeNow()) : left);

/** An agent wants something to be seen. `agent`: how it is called; `name`: what it shows; `back`: gives the panel the page it has now, which the talk alone does not know. */
export function hearShow({ id, chatId, what, closed }: ShowFrame, around: { width: Width; isTwo: boolean; agent: string; name: string; back(): void }): void {
  const answer = (how: 'shown' | 'offered') => here().connection.send({ type: 'shown', id, how });
  const to = placeShown(chatId, what);
  const address = addressOf(to);
  if (closed) {
    const isOpen = standing() === address;
    const putBack = opened.get(address);
    if ((isOpen && isInUse()) || !putBack) return answer('offered');
    opened.delete(address);
    const tab = tabOf(what);
    if (tab && tabsOfChat(chatId).some((one) => isSame(one, tab))) closeTab(chatId, tab, { forGood: true });
    if (note.address === address) drop(note.id);
    if (isOpen) {
      go(talkOf(chatId), { replace: true });
      putBack();
    }
    return answer('shown');
  }
  const { agent, name, back } = around;
  const before = placeNow();
  const open = () => {
    if (what.view === 'terminal') keepQuiet(what.path ?? '');
    opened.set(address, back);
    // From page to page of the panel is no step one would want to walk back.
    go(to, { replace: !isTalk(before) });
  };
  if (standing() === address) return answer('shown');
  drop(note.id);
  if (!mayOpen(chatId, what, around)) {
    offer(t('frame.offeredBy', { agent, page: name }), t('frame.see'), () => go(to));
    note = { id: lastNote()!.id, address };
    return answer('offered');
  }
  open();
  tell(() => t('frame.shownBy', { agent, page: name }), async () => {
    // Somebody went on from there: then that is where they want to be.
    if (standing() !== address) return;
    shut(chatId);
    opened.delete(address);
    go(before, { replace: true });
    back();
  });
  note = { id: lastNote()!.id, address };
  answer('shown');
}
