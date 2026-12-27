import { statfsSync } from 'node:fs';

import type { Room } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Route } from './http.ts';
import type { Store } from './store/open.ts';

const gigabyte = 1e9;
const day = 24 * 60 * 60_000;
/** Below that a word is due. */
const low = 5 * gigabyte;
/** So much is to be left once every chat that is at work has taken what one may take: packages, a build, a copy of a project. */
const left = 2 * gigabyte;
const forOneChat = gigabyte;
/** Below that nothing new begins by itself. */
const tight = gigabyte;
/** Below that it counts as full: that is said by `troubles.ts`, stays until there is room, and is not said twice. */
export const full = 1e8;
const seenAs = 'room-seen';

/** What a program of this person may still write on the disk of this folder. Null: it does not say. */
export function freeAt(folder: string): number | null {
  try {
    const { bavail, bsize } = statfsSync(folder);
    return bavail * bsize;
  } catch {
    return null;
  }
}

/**
 * Whether the disk has room for what the agents still do, said before it is full and at most once a day.
 * shortcut: only the disk of our data folder, where also the folders of goals are; a project on another disk is not looked at.
 */
export function roomOn({ store, home, now, news, freeNow = () => freeAt(home), everyMs = 60_000 }: {
  store: Store;
  home: string;
  now(): number;
  news(...topics: Topic[]): void;
  freeNow?(): number | null;
  everyMs?: number;
}) {
  const isTight = (free = freeNow()) => free !== null && free < tight;

  function room(): Room {
    const free = freeNow();
    if (free === null || free < full || (free >= low && free - store.chats.busy().length * forOneChat >= left)) return { low: null };
    const seen = store.settings.get('all', seenAs) as { at: number; waits: boolean } | null;
    const waits = isTight(free);
    // That schedules wait now is another word than that there is little room.
    if (seen && now() - seen.at < day && (seen.waits || !waits)) return { low: null };
    // In steps: a page does not have to hear of every file.
    return { low: { free: Math.floor(free / 1e8) * 1e8, waits } };
  }

  let said = JSON.stringify(room());
  function look(): void {
    const next = JSON.stringify(room());
    if (next === said) return;
    said = next;
    news('room');
  }
  const timer = setInterval(look, everyMs).unref();

  const routes: Route[] = [
    { method: 'GET', path: '/api/room', for: 'device', run: () => ({ body: room() }) },
    {
      method: 'POST',
      path: '/api/room/seen',
      for: 'device',
      run() {
        store.settings.set('all', seenAs, { at: now(), waits: isTight() });
        look();
        return { body: room() };
      },
    },
  ];
  return { routes, look, isTight: () => isTight(), close: () => clearInterval(timer) };
}
