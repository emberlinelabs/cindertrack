import { useSyncExternalStore } from 'react';

import type { Outgoing } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import { act } from '../live/act.ts';
import { putAhead } from './draft.ts';

/** A waiting message that is being changed: on this page, or on one of this browser that is gone, for its words outlive the page. */
export interface Rewrite {
  id: string;
  /** The page, as the core knows it (`Outgoing.changing`). */
  by: string;
  /** The words of the message when it was opened. */
  was: string;
  text: string;
  /** The core has it and has not answered. */
  isSaving?: boolean;
  /** The core has said that it cannot be changed here any more. */
  isLost?: boolean;
}

const storedAs = 'cindertrack.rewrite.';
const pageAs = 'cindertrack.page';
/**
 * So often the page says that it is still there; the core waits for 90 seconds (`changeHeldFor`). Twice in that time while it is seen, so that one may
 * get lost, and well under a minute, so that it is due each time the browser wakes a hidden page, which is once a minute.
 */
const sayEvery = 40_000;
/** No hand on this page for so long: the field was forgotten, and must not hold up the others. */
const forgottenAfter = 10 * 60_000;

let page = '';
/**
 * A name for this window. It stays over a reload, and over the end a phone makes of an app that is put away. As long as the window is looked at the
 * name lies nowhere: one that is opened out of it begins with a copy of all that lies in its store, and is another page.
 */
export function thisPage(): string {
  if (page) return page;
  page = newId();
  try {
    page = sessionStorage.getItem(pageAs) ?? page;
    sessionStorage.removeItem(pageAs);
  } catch {
    // Then it lives until the reload.
  }
  const leave = (isLeft: boolean) => {
    try {
      if (isLeft) sessionStorage.setItem(pageAs, page);
      else sessionStorage.removeItem(pageAs);
    } catch {
      // As above.
    }
  };
  addEventListener('pagehide', () => leave(true));
  document.addEventListener('visibilitychange', () => leave(document.visibilityState === 'hidden'));
  return page;
}

const rewrites = new Map<string, Rewrite | null>();
const beats = new Map<string, ReturnType<typeof setInterval>>();
const listeners = new Set<() => void>();
const isOther = (one: Rewrite | null): boolean => one !== null && one.by !== thisPage();

function load(chatId: string): Rewrite | null {
  try {
    const stored = JSON.parse(localStorage.getItem(storedAs + chatId) ?? 'null');
    return stored && { ...stored, isSaving: false, isLost: false };
  } catch {
    return null;
  }
}
export function rewriteOf(chatId: string): Rewrite | null {
  if (!rewrites.has(chatId)) rewrites.set(chatId, load(chatId));
  return rewrites.get(chatId)!;
}
function keep(chatId: string, next: Rewrite | null): void {
  rewrites.set(chatId, next);
  try {
    if (next) localStorage.setItem(storedAs + chatId, JSON.stringify(next));
    else localStorage.removeItem(storedAs + chatId);
  } catch {
    // Full or forbidden: then it lives as long as the page.
  }
  for (const listener of listeners) listener();
}

/** Another tab writes there, so it lives and looks after its words itself. */
function heard({ key }: StorageEvent): void {
  if (!key?.startsWith(storedAs)) return;
  const chatId = key.slice(storedAs.length);
  if (!isOther(rewriteOf(chatId))) return;
  rewrites.set(chatId, null);
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) addEventListener('storage', heard);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) removeEventListener('storage', heard);
  };
}
export const useRewrite = (chatId: string): Rewrite | null => useSyncExternalStore(subscribe, () => rewriteOf(chatId));

const letGo = (chatId: string, { id, by }: Rewrite): void => void act({ type: 'queue-hold', chatId, messageId: id, by, held: false }).catch(() => {});

let touchedAt = Date.now();
const touched = () => void (touchedAt = Date.now());

/** Says to the core that the message is being changed here, now and from then on, also while the person looks at another chat. */
export function keepHolding(chatId: string): void {
  for (const sign of ['pointerdown', 'pointermove', 'keydown']) addEventListener(sign, touched, { passive: true });
  clearInterval(beats.get(chatId));
  const say = () => {
    const mine = rewriteOf(chatId);
    if (!mine || isOther(mine)) return clearInterval(beats.get(chatId));
    if (mine.isSaving || Date.now() - touchedAt > forgottenAfter) return;
    act({ type: 'queue-hold', chatId, messageId: mine.id, by: mine.by, held: true }).catch(({ code }: { code?: string }) => {
      const now = rewriteOf(chatId);
      // Without a line, or with a core that does not know this yet, one writes on.
      if (now?.id === mine.id && !now.isSaving && (code === 'not-waiting' || code === 'being-changed')) keep(chatId, { ...now, isLost: true });
    });
  };
  beats.set(chatId, setInterval(say, sayEvery));
  say();
}

/** Opens a message here; one that a page of this browser has left opens with the words that were written there. */
export function beginRewrite(chatId: string, { id, text }: Outgoing): void {
  const before = rewriteOf(chatId);
  if (before) letGo(chatId, before);
  if (before && before.id !== id && isOther(before) && before.text !== before.was) putAhead(chatId, { text: before.text, files: [] });
  keep(chatId, { id, by: thisPage(), was: text, text: before?.id === id ? before.text : text });
}
export const writeRewrite = (chatId: string, text: string): void => keep(chatId, { ...rewriteOf(chatId)!, text });

/** Takes it away and gives it back, once. */
export function takeRewrite(chatId: string): Rewrite | null {
  const mine = rewriteOf(chatId);
  if (mine) keep(chatId, null);
  return mine;
}
export function cancelRewrite(chatId: string): void {
  const mine = takeRewrite(chatId);
  if (mine) letGo(chatId, mine);
}
/** The words stay here until the core has said yes. Throws where they are in their field again; where the message has gone they are `lost`, which is told for itself. */
export async function saveRewrite(chatId: string, action: Action): Promise<void> {
  const mine = { ...rewriteOf(chatId)!, isSaving: true };
  keep(chatId, mine);
  // Another one may be opened before the answer comes: that one is not touched.
  const isStill = () => rewriteOf(chatId) === mine;
  try {
    await act(action);
  } catch (error) {
    if (!isStill()) {
      putAhead(chatId, { text: mine.text, files: [] });
      throw error;
    }
    const isLost = (error as { code?: string }).code === 'not-waiting';
    keep(chatId, { ...mine, isSaving: false, isLost });
    if (!isLost) throw error;
    return;
  }
  if (isStill()) keep(chatId, null);
}

/**
 * What has become of it, by the message as it waits now, if it does. `lost`: its words can only go into the box. `left`: a page that is gone had it
 * open, and nobody holds it any more. `held`: the core still waits for that page.
 */
export function fateOf(one: Rewrite, message: Outgoing | undefined): 'open' | 'saved' | 'lost' | 'left' | 'held' {
  if (one.isSaving) return 'open';
  if (one.isLost || !message) return 'lost';
  if (one.text !== one.was && message.text === one.text) return 'saved';
  if (message.text !== one.was || (message.changing && message.changing !== one.by)) return 'lost';
  return !isOther(one) ? 'open' : message.changing ? 'held' : 'left';
}

export function forgetRewrites(): void {
  for (const beat of beats.values()) clearInterval(beat);
  beats.clear();
  rewrites.clear();
}
