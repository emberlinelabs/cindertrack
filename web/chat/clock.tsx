import { useEffect, useReducer } from 'react';
import { duration } from '../words/words.ts';

/** How long something has been going on. It draws only itself again, and stands still when nobody looks. */
export function Clock({ since }: { since: number }) {
  const [, draw] = useReducer((count: number) => count + 1, 0);
  const gone = Date.now() - since;
  useEffect(() => {
    // Seconds are said only in the first minute.
    const next = setTimeout(draw, gone < 60_000 ? 1000 - (gone % 1000) : 60_000 - (gone % 60_000));
    return () => clearTimeout(next);
  });
  return gone >= 1000 && <time>{duration(gone)}</time>;
}
