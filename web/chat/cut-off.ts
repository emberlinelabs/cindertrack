import { useRef } from 'react';
import type { Item } from '../../protocol/items.ts';
import type { ChatView } from '../live/store.ts';

/**
 * So much has come that the core sent only the newest rows, and what the person reads stands further up. The rows that were there stay until
 * the older ones reach as far up again: else the page would have to wait at its top.
 * `reads`: the seq from which on they read, asked for as it was last drawn. Null: they are at the end, and see what is new at once.
 */
export function useNotCutOff({ rows, isLoaded, isComplete, isMissed, from = rows[0]?.firstSeq ?? Infinity }: ChatView, reads: (isMissed: boolean) => number | null): { rows: Item[]; isCutOff: boolean; isMissed: boolean } {
  const had = useRef({ rows, from: Infinity, told: rows });
  // Only the first time: who then goes to the end wants to be there.
  const isNews = isMissed === true && rows !== had.current.told;
  const reading = isLoaded && !isComplete && from > had.current.from ? reads(isNews) : null;
  // Rows further up than what was loaded were not there before.
  const isCutOff = reading !== null && from > Math.max(reading, had.current.from);
  had.current = isCutOff ? { ...had.current, told: rows } : { rows, from: isLoaded ? from : Infinity, told: rows };
  return { rows: had.current.rows, isCutOff, isMissed: isNews };
}
