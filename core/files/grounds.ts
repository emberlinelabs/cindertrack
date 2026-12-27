import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Refusal } from '../refusal.ts';
import { within } from './places.ts';

/** Which folders of this computer a core may open. This is the one place that decides it: whoever takes a path from a person asks here. */
export interface Grounds {
  /** `place`: links in it are followed, whether it is there or not. */
  has(place: string): boolean;
  /** Folders for temporary files, where agents keep what their commands said. They may be read. */
  temporary: string[];
}

/** Of the owner: all of it, but for what belongs to the people they have invited. */
export const groundsOfOwner = (home: string): Grounds => ({
  has: (place) => within(realOf(path.join(home, 'people')), realOf(place)) === null,
  temporary: [tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])],
});

/** Of an invited person: these folders and what lies in them. `/tmp` is everybody's, so it is not theirs. */
export const groundsWithin = (roots: () => string[]): Grounds => ({
  has: (place) => roots().some((root) => within(realOf(root), realOf(place)) !== null),
  temporary: [tmpdir()],
});

/** One answer for what is there and what is not: nobody learns what lies elsewhere. */
export function insist(grounds: Grounds, place: string): void {
  if (!grounds.has(place)) throw new Refusal(403, 'outside', `${place} is not one of the folders you may open here.`);
}

/** Where this really is, links followed, also when its last parts are not there. */
export function realOf(place: string): string {
  try {
    return realpathSync.native(place);
  } catch {
    const parent = path.dirname(place);
    return parent === place ? place : path.join(realOf(parent), path.basename(place));
  }
}
