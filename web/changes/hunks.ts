import type { Hunk } from '../../protocol/git.ts';
import { visible } from '../../protocol/visible.ts';

/** Lines of the new side that a person opened between two hunks. */
export interface Opened {
  first: number;
  lines: string[];
}

export type Row =
  | { kind: 'kept' | 'added' | 'removed'; /** Number on each side, null where it is not. */ old: number | null; new: number | null; text: string; noEnd: boolean; cut: boolean }
  /** Lines that are not shown, from `first` to `last` of the new side. `last` null: to the end of the file, and nobody knows yet where that is. */
  | { kind: 'hidden'; first: number; last: number | null; /** How far the numbers of both sides are apart here. */ apart: number; heading: string };

/** A line as it is shown, with every sign it has. Marks and colours count its letters; a remark takes the text itself. */
export const seenOf = (row: Row): string => (row.kind === 'hidden' ? '' : visible(row.text));

/** Rows from top to bottom. `end`: the number of lines of the new side, once it is known; with 0 nothing is hidden below. */
export function rowsOf(hunks: Hunk[], opened: Opened[] = [], end: number | null = null): Row[] {
  const rows: Row[] = [];
  const texts = new Map(opened.flatMap(({ first, lines }) => lines.map((text, at) => [first + at, text] as const)));
  let next = 1;
  let apart = 0;

  const between = (last: number | null, heading: string) => {
    const known = last ?? Math.max(next - 1, ...texts.keys());
    let hidden: number | null = null;
    const close = (to: number | null) => {
      if (hidden !== null) rows.push({ kind: 'hidden', first: hidden, last: to, apart, heading: to === last ? heading : '' });
      hidden = null;
    };
    for (let number = next; number <= known; number++) {
      const text = texts.get(number);
      if (text === undefined) hidden ??= number;
      else {
        close(number - 1);
        rows.push({ kind: 'kept', old: number - apart, new: number, text, noEnd: false, cut: false });
      }
    }
    if (last === null) hidden ??= known + 1;
    close(last);
  };

  for (const hunk of hunks) {
    // A side without lines is numbered by the line before it.
    const signs = hunk.lines.map((line) => line[0]);
    const firstNew = signs.some((sign) => sign !== '-' && sign !== '\\') ? hunk.new : hunk.new + 1;
    const firstOld = signs.some((sign) => sign !== '+' && sign !== '\\') ? hunk.old : hunk.old + 1;
    between(firstNew - 1, hunk.heading);
    let [old, now] = [firstOld, firstNew];
    hunk.lines.forEach((line, at) => {
      const text = line.slice(1);
      const cut = hunk.cut.includes(at);
      if (line === '\\') {
        const before = rows.at(-1);
        if (before && before.kind !== 'hidden') before.noEnd = true;
      } else if (line[0] === '+') rows.push({ kind: 'added', old: null, new: now++, text, noEnd: false, cut });
      else if (line[0] === '-') rows.push({ kind: 'removed', old: old++, new: null, text, noEnd: false, cut });
      else rows.push({ kind: 'kept', old: old++, new: now++, text, noEnd: false, cut });
    });
    [next, apart] = [now, now - old];
  }
  if (hunks.length && end !== 0 && (end === null || next <= end)) between(end, '');
  return rows;
}

/** Which lines of the new side to ask for when a hidden stretch is opened from its upper or lower side, or as a whole. */
export function toOpen(row: Row & { kind: 'hidden' }, side: 'above' | 'below' | 'all', step = 20): { first: number; last: number } {
  // The core gives 2,000 lines at a time.
  const last = Math.min(row.last ?? Infinity, row.first + (side === 'all' ? 2000 : step) - 1);
  if (side !== 'below' || row.last === null) return { first: row.first, last };
  return { first: Math.max(row.first, row.last - step + 1), last: row.last };
}

/**
 * The rows a remark is about, when somebody goes from one row to another: as far as they stand on one side without a hidden stretch between.
 * `from` and `to` are places in `rows`; null where no line is.
 */
export function runOf(rows: Row[], from: number, to: number): { side: 'old' | 'new'; first: number; last: number; rows: [number, number] } | null {
  const begin = rows[from];
  if (!begin || begin.kind === 'hidden') return null;
  const side = begin.kind === 'removed' ? 'old' : 'new';
  const step = to < from ? -1 : 1;
  let last = from;
  for (let at = from; at !== to + step; at += step) {
    const row = rows[at];
    if (!row || row.kind === 'hidden') break;
    // Removed and added lines stand among each other: those of the other side are passed over.
    if (side === 'old' ? row.kind === 'removed' : row.kind !== 'removed') last = at;
    else if (side === 'old' && row.kind === 'kept') break;
  }
  const [top, bottom] = [Math.min(from, last), Math.max(from, last)];
  const number = (at: number) => (rows[at] as Row & { kind: 'kept' })[side]!;
  return { side, first: number(top), last: number(bottom), rows: [top, bottom] };
}

/** The row under which a remark stands: its last line, or where that has gone to since. -1: it is not here any more, or could be one of several. */
export function placeOf(rows: Row[], { side, last, code }: { side: 'old' | 'new'; last: number; code?: string }): number {
  const alike = rows.flatMap((row, at) => (row.kind !== 'hidden' && (row.kind === 'removed') === (side === 'old') && (code === undefined ? row[side] === last : row.text === code) ? [{ at, number: row[side] }] : []));
  return (alike.find(({ number }) => number === last) ?? (alike.length === 1 ? alike[0]! : { at: -1 })).at;
}
