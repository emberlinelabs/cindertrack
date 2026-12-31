import path from 'node:path';

import type { Closed, Permission } from '../protocol/commands.ts';
import type { Act, FileChange } from '../protocol/events.ts';
import { realPlace } from './guarded.ts';

/** What an agent is told that wants to see it. */
export const closedWords = 'This belongs to CinderTrack itself: the way into the app, keys and other chats. No agent may open it. Go on without it.';

/** Whether this lies in what is closed to agents, links followed. */
export function isClosed(closed: readonly Closed[], place: string): boolean {
  const real = realPlace(place) ?? place;
  return closed.some(({ folder, open }) => {
    const below = path.relative(realPlace(folder) ?? folder, real).split(path.sep);
    const isOutside = below[0] === '..' || path.isAbsolute(below.join(path.sep));
    return !isOutside && !open.some((one) => one.split('/').every((part, at) => (part === '*' ? below[at] !== undefined : below[at] === part)));
  });
}

/** One that is moved is taken away from somewhere, too. */
export const placesIn = ({ path: place, from }: FileChange): string[] => (from === undefined ? [place] : [place, from]);

/**
 * Whether a call is refused for the place it is about, whatever the mode of the chat and without a question. For a command that is so only where the
 * agent may do nothing but read: elsewhere the person sees it first, or has allowed everything. `home`: what "~" stands for; `ownHome`: what it is to the
 * agent itself, where only its commands are at home with the person.
 */
export function wantsClosed(closed: readonly Closed[], act: Act, { folder, home, ownHome = home, permission }: { folder: string; home: string; ownHome?: string | undefined; permission: Permission }): boolean {
  const isAt = (place: string, its: string) => isClosed(closed, path.resolve(folder, place.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, its)));
  const isIt = (place: string) => isAt(place, home) || (ownHome !== home && isAt(place, ownHome));
  switch (act.kind) {
    case 'read': return isIt(act.path);
    case 'change': return act.files.flatMap(placesIn).some(isIt);
    case 'search': return act.where !== undefined && isIt(act.where);
    // shortcut: only what stands there as a path. What a script reads, or a variable holds, nobody sees here.
    case 'run': return (permission === 'read' || permission === 'plan') && [...new Set(act.command.split(/[\s"'`=()<>|;&]+/))].some((word) => word.includes('/') && isAt(word, home));
    default: return false;
  }
}
