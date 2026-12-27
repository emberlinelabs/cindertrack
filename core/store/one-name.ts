import path from 'node:path';

import { realPlace } from '../../adapters/guarded.ts';
import type { Act } from '../../protocol/events.ts';
import { within } from '../files/places.ts';

/** `~/x`, `skill://x`: no place that could be looked up from the folder. */
const isElsewhere = /^~|^[a-z][\w+.-]+:\/\//i;

/**
 * The files of an act, each under its one name: whole, links followed, and below the chat's folder as that itself is called. Agents name the
 * same file now from their folder, now whole, now through a link, also within one act.
 */
export function withOneName(act: Act, folder: string): Act {
  const nameOf = (said: string, isGone = false): string => {
    if (!said || isElsewhere.test(said)) return said;
    const whole = path.resolve(folder, said);
    // Of a link that is taken away it is the link that goes, not what it leads to.
    const above = isGone ? realPlace(path.dirname(whole)) : null;
    const real = isGone ? above && path.join(above, path.basename(whole)) : realPlace(whole);
    if (!real) return whole;
    const way = within(realPlace(folder) ?? folder, real);
    return way === null ? real : path.join(folder, way);
  };
  if (act.kind === 'read') return { ...act, path: nameOf(act.path) };
  if (act.kind !== 'change') return act;
  return { ...act, files: act.files.map((file) => ({ ...file, path: nameOf(file.path, file.how === 'delete'), ...(file.from && { from: nameOf(file.from, true) }) })) };
}
