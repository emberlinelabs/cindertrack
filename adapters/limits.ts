import type { Limit } from './contract.ts';

/** What the providers say of time and shares, read in one way. Nothing here ever makes a zero of what it does not know. */

/** Milliseconds, out of a date in words, seconds or milliseconds. Null: none, which some write as the year 1970. */
export function whenOf(value: unknown): number | null {
  const at = typeof value === 'number' ? (value < 1e11 ? value * 1_000 : value) : typeof value === 'string' && value ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at > 366 * 24 * 60 * 60_000 ? at : null;
}

/** `share` from 0 to 1, null where nobody said. */
export function limitOf(id: string, share: number | null | undefined, resetsAt: number | null): Limit[] {
  return typeof share === 'number' && Number.isFinite(share) ? [{ id, share: Math.min(1, Math.max(0, share)), resetsAt, blocked: share >= 1 }] : [];
}
