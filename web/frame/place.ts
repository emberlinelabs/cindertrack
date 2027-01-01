import { useSyncExternalStore } from 'react';
import { idOfNew, projectOfNew } from '../live/not-yet.ts';
import { roomForTwo } from './width.ts';

/** What a page of the panel can show, by the name it has in the address. A new one also needs its piece in `pieces.tsx` and its word `frame.<name>`. */
export const panelViews = ['changes', 'files', 'terminal', 'flow', 'stats', 'browser', 'simulator', 'agent'] as const;
export type PanelView = (typeof panelViews)[number];

/** Where one is. The address bar is the only truth about it. `list`: on a phone the list of chats itself; beside it stands a new chat. */
export type Place =
  | { view: 'list' }
  | { view: 'new'; projectId?: string }
  | { view: 'chat'; chatId: string; itemId?: string }
  /** An agent that works for the one of this chat and has no chat itself, by the act that called it; `itemId`: a row of its own. */
  | { view: 'helper'; chatId: string; helperId: string; itemId?: string }
  | { view: 'goal'; goalId: string }
  | { view: 'goals'; chatId: string }
  | { view: 'all' }
  /** Chats that were begun with the same words for several models, side by side. */
  | { view: 'compare'; id: string }
  /** `id`: one of them, or `new`. */
  | { view: 'schedules'; id?: string; change?: boolean }
  /** `project`: the one its page is about, where it can be about one. */
  | { view: 'settings'; page?: string; project?: string }
  /** A chat that was begun in the agent's own program, by the agent's id of it. */
  | { view: 'outside'; adapter: string; id: string }
  /** A screen an agent made: beside its chat, or alone with `full`. */
  | { view: 'surface'; surfaceId: string; full?: true }
  /**
   * `path`: a file, the id of a shell, for `flow` the goal it is of (without it the flow is that of the chat), for `agent` which subagent of this
   * chat (`crew/where.ts`); `itemId`: a row of that one.
   */
  | { view: PanelView; chatId: string; path?: string; itemId?: string }
  | { view: 'pair' };

const part = encodeURIComponent;
const asked = (name: string, value: string | undefined) => (value ? `?${name}=${part(value)}` : '');

/** A page of the settings can be about one thing of its list: `skills:/a/folder`. The id of an agent of one's own has a colon too, and is one word. */
export function settingsPage(page: string): { page: string; thing?: string } {
  const at = page.startsWith('agent-') ? -1 : page.indexOf(':');
  return at < 0 ? { page } : { page: page.slice(0, at), thing: page.slice(at + 1) };
}

/** The thing of the page `work` under which the models of "Plan and delegate" are chosen. */
export const settingUp = 'set-up';
/** Before the chat whose own workflow is laid on the page `work`; a new one by the name of its draft. */
export const ofChat = 'chat:';
export const workflowOf = (chatId: string): Place => ({ view: 'settings', page: `work:${ofChat}${chatId}` });

/** From there back to the chat, or to the new one. */
export function talkBehind(chatId: string): Place {
  const projectId = projectOfNew(chatId);
  return projectId === null ? { view: 'chat', chatId } : { view: 'new', projectId };
}

/** Two chats that stand side by side, in their order. The one the path is about has the focus. */
export type Both = readonly [string, string];

/** For the `href` of a link: with ⌘ the browser opens it in a tab of its own. */
export function addressOf(place: Place, both: Both | null = null): string {
  const address = addressOfOne(place);
  return both ? `${address}${address.includes('?') ? '&' : '?'}both=${both.map(part).join(',')}` : address;
}

function addressOfOne(place: Place): string {
  const projectId = 'chatId' in place ? projectOfNew(place.chatId) : null;
  if (projectId !== null) return `/new${asked('in', projectId)}${place.view === 'chat' ? '' : `&tool=${place.view}${'path' in place && place.path ? `&path=${part(place.path)}` : ''}`}`;
  switch (place.view) {
    case 'list': return '/';
    case 'new': return `/new${asked('in', place.projectId)}`;
    case 'chat': return `/chat/${part(place.chatId)}${asked('at', place.itemId)}`;
    case 'helper': return `/chat/${part(place.chatId)}/agent/${part(place.helperId)}${asked('at', place.itemId)}`;
    case 'goal': return `/goal/${part(place.goalId)}`;
    case 'goals': return `/chat/${part(place.chatId)}/goals`;
    case 'all': return '/goals';
    case 'compare': return `/compare/${part(place.id)}`;
    case 'schedules': return `/schedules${place.id ? `/${part(place.id)}${place.change ? '/change' : ''}` : ''}`;
    case 'settings': return `/settings${place.page ? `/${part(place.page)}` : ''}${asked('in', place.project)}`;
    case 'pair': return '/pair';
    case 'outside': return `/outside/${part(place.adapter)}/${part(place.id)}`;
    case 'surface': return `/surface/${part(place.surfaceId)}${place.full ? '/full' : ''}`;
    default: return `/chat/${part(place.chatId)}/${place.view}${asked('path', place.path)}${place.path && place.itemId ? `&at=${part(place.itemId)}` : ''}`;
  }
}

/** An address nobody made leads to the list. */
export function placeAt({ pathname, search }: Pick<Location, 'pathname' | 'search'>): Place {
  const query = new URLSearchParams(search);
  const [first, id, page, thing] = pathname.split('/').slice(1).map(decoded);
  if (first === 'new') {
    const [projectId, view, path] = [query.get('in'), panelViews.find((one) => one === query.get('tool')), query.get('path')];
    return projectId && view ? { view, chatId: idOfNew(projectId), ...(path && { path }) } : { view: 'new', ...(projectId && { projectId }) };
  }
  if (first === 'chat' && id) {
    if (page === 'goals') return { view: 'goals', chatId: id };
    if (page === 'agent' && thing) return { view: 'helper', chatId: id, helperId: thing, ...(query.get('at') && { itemId: query.get('at')! }) };
    const view = panelViews.find((one) => one === page);
    if (view) return { view, chatId: id, ...(query.get('path') && { path: query.get('path')!, ...(query.get('at') && { itemId: query.get('at')! }) }) };
    return { view: 'chat', chatId: id, ...(query.get('at') && { itemId: query.get('at')! }) };
  }
  if (first === 'goal' && id) return { view: 'goal', goalId: id };
  if (first === 'outside' && id && page) return { view: 'outside', adapter: id, id: page };
  if (first === 'surface' && id) return { view: 'surface', surfaceId: id, ...(page === 'full' && { full: true }) };
  if (first === 'goals') return { view: 'all' };
  if (first === 'compare' && id) return { view: 'compare', id };
  if (first === 'schedules') return { view: 'schedules', ...(id && { id, ...(page === 'change' && { change: true }) }) };
  if (first === 'pair') return { view: 'pair' };
  if (first === 'settings') return { view: 'settings', ...(id && { page: id }), ...(query.get('in') && { project: query.get('in')! }) };
  return { view: 'list' };
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '';
  }
}

/** Null where there is no second chat, and where the path is about neither of the two. */
export function bothAt(at: Pick<Location, 'pathname' | 'search'>): Both | null {
  const [one, other, more] = new URLSearchParams(at.search).get('both')?.split(',') ?? [];
  const place = placeAt(at);
  if (!one || !other || more !== undefined || one === other || !isOfChat(place)) return null;
  return 'chatId' in place && place.chatId !== one && place.chatId !== other ? null : [one, other];
}
const isOfChat = (place: Place) => 'chatId' in place || place.view === 'goal' || (place.view === 'surface' && !place.full);

const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };
let read: { href: string; place: Place; both: Both | null } | undefined;
/** The chat that had the focus last: the address of a goal does not say whose it is. */
let inFocus: string | null = null;
/** The sub agent one reads, by its chat: a page of the panel and the second chat stand beside it, and their addresses do not name it. */
const reading = new Map<string, Place>();

/** How many steps of ours this page is from the first one; `isTaken`: the browser is on its way back to where one still is. */
const depthNow = (): number => (history.state as { depth?: number } | null)?.depth ?? 0;
let depth = depthNow();
let isTaken = false;
let isOurs = false;
/** The chat one stood at before the last step, if that was a step back. */
let backFrom: string | null = null;
export const cameBackFrom = (): string | null => backFrom;
/** Whose goal or screen the address is about, which it does not say. */
export const standsAt = (chatId: string): void => void (inFocus = chatId);

/** What lies over the page, uppermost first: a dialog that opens closes every menu, so a menu lies over the dialogs. */
function closeUppermost(): boolean {
  const [menu, dialog] = ['[popover="auto"]:popover-open', 'dialog:modal'].map((open) => [...document.querySelectorAll<HTMLElement>(open)].at(-1));
  if (menu) menu.hidePopover();
  else (dialog as HTMLDialogElement | undefined)?.close();
  return Boolean(menu ?? dialog);
}

/** The way back of the browser, and the swipe of a phone, close what lies over the page first: the step is taken back before anybody hears of it. */
function stepped(): void {
  const at = depthNow();
  isTaken = at < depth && !isOurs && !isTaken && closeUppermost();
  isOurs = false;
  if (isTaken) return history.go(depth - at);
  // Forward, also by the menu of the desktop app: what one asked for must not lie under a dialog.
  if (at > depth) while (closeUppermost());
  backFrom = at < depth ? inFocus : null;
  depth = at;
  tell();
}

/** The same step by a button of ours, which closes itself what it stands in. */
export function back(): void {
  isOurs = true;
  history.back();
}

function now(): NonNullable<typeof read> {
  if (read?.href !== location.href && !(read && isTaken)) {
    read = { href: location.href, place: placeAt(location), both: bothAt(location) };
    if ('chatId' in read.place) inFocus = read.place.chatId;
    follow(read.place, read.both);
  }
  return read!;
}
function follow(place: Place, both: Both | null): void {
  const chatId = 'chatId' in place ? place.chatId : null;
  for (const id of reading.keys()) if (id !== chatId && !both?.includes(id)) reading.delete(id);
  if (place.view === 'helper') reading.set(place.chatId, place);
  else if (place.view === 'chat') reading.delete(place.chatId);
}
/** What stands in the middle for this chat: its talk, or the sub agent of it one reads. */
export function talkOf(chatId: string): Place {
  now();
  return reading.get(chatId) ?? { view: 'chat', chatId };
}
export const isTalk = ({ view }: Place): boolean => view === 'chat' || view === 'helper';
export const placeNow = (): Place => now().place;
export const bothNow = (): Both | null => now().both;

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) addEventListener('popstate', stepped);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) removeEventListener('popstate', stepped);
  };
}

export const usePlace = (): Place => useSyncExternalStore(subscribe, placeNow);
export const useBoth = (): Both | null => useSyncExternalStore(subscribe, bothNow);

const here = () => location.pathname + location.search;

/** Two chats stay two: a third one takes the place of the one with the focus. */
function carried(place: Place): Both | null {
  const { both } = now();
  if (!both || !isOfChat(place)) return null;
  if (!('chatId' in place) || both.includes(place.chatId)) return both;
  const leaves = both.indexOf(inFocus ?? '') === 1 ? 1 : 0;
  return leaves === 0 ? [place.chatId, both[1]] : [both[0], place.chatId];
}

export function go(place: Place, how: { replace?: boolean } = {}): void {
  move(addressOf(place, carried(place)), how);
}

function move(to: string, how: { replace?: boolean } = {}): void {
  if (to === here()) return;
  backFrom = null;
  if (how.replace) history.replaceState(history.state, '', to);
  else history.pushState({ from: here(), depth: ++depth }, '', to);
  tell();
}

/** One step up. Where one came from there it is the browser's own way back, so that its button and the swipe on a phone never go in circles. */
export function goUp(to: Place): void {
  if ((history.state as { from?: string } | null)?.from === addressOf(to, carried(to))) back();
  else go(to, { replace: true });
}

/** Opens a chat beside the one that is open. Without one, or without the room for two, it is simply opened. */
export function openBeside(chatId: string): void {
  const { place, both } = now();
  const to: Place = { view: 'chat', chatId };
  const open = isOfChat(place) ? inFocus : null;
  if (!open || open === chatId || both?.includes(chatId) || !roomForTwo.matches) return go(to);
  move(addressOf(to, both?.[1] === open ? [chatId, open] : [open, chatId]));
}

/** The focus goes over to the other one of two. That is no step one would want to walk back. */
export function focusOn(chatId: string): void {
  const { both } = now();
  if (both?.includes(chatId) && inFocus !== chatId) move(addressOf(talkOf(chatId), both), { replace: true });
}

/** Of two the other one stays. */
export function closeOne(chatId: string): void {
  const stays = now().both?.find((id) => id !== chatId);
  if (stays) move(addressOf(talkOf(stays)));
}

/** Out of a page that stands aside, such as the settings: to where one came from, and else to this. */
export function goBack(otherwise: Place): void {
  if ((history.state as { from?: string } | null)?.from) back();
  else go(otherwise, { replace: true });
}

/** A plain press on a link of ours changes the place without a new page. Gives back what ends it. */
export function takeLinks(open: (place: Place) => void = go): () => void {
  const hear = (event: MouseEvent) => {
    const link = (event.target as Element | null)?.closest?.('a');
    if (!link?.href || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.origin !== location.origin || (link.target && link.target !== '_self') || link.hasAttribute('download') || link.getAttribute('href')!.startsWith('#')) return;
    if (/^\/(?:api|assets|shells)\//.test(link.pathname)) return;
    event.preventDefault();
    open(placeAt(link));
  };
  document.addEventListener('click', hear);
  return () => document.removeEventListener('click', hear);
}
