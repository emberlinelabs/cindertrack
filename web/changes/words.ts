import { seenOf, type Row } from './hunks.ts';

/** From and to, as places in the text of a line. */
export type Span = [number, number];

const longest = 400;
const alike = 0.3;

/** The words that differ between two versions of a line; null when it is hardly the same line, and marks would only confuse. */
export function wordsOf(old: string, now: string): { old: Span[]; new: Span[] } | null {
  if (old.length > longest || now.length > longest) return null;
  const [a, b] = [partsOf(old), partsOf(now)];
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let bottom = 0;
  while (bottom < a.length - top && bottom < b.length - top && a.at(-1 - bottom) === b.at(-1 - bottom)) bottom++;

  // The longest row of words that both have, in the part that is left.
  const [rows, columns] = [a.length - top - bottom, b.length - top - bottom];
  const best = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      const [one, other] = [a[top + i]!, b[top + j]!];
      best[i]![j] = one === other ? best[i + 1]![j + 1]! + one.length : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  const [keptOld, keptNew] = [a.map((_, at) => at < top || at >= a.length - bottom), b.map((_, at) => at < top || at >= b.length - bottom)];
  for (let i = 0, j = 0; i < rows && j < columns; ) {
    if (a[top + i] === b[top + j]) keptOld[top + i++] = keptNew[top + j++] = true;
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }

  const solid = (parts: string[], only: (at: number) => boolean) => parts.reduce((sum, part, at) => sum + (only(at) ? part.trim().length : 0), 0);
  const all = solid(a, () => true) + solid(b, () => true);
  if (all > 0 && (2 * solid(a, (at) => keptOld[at]!)) / all < alike) return null;
  return { old: spansOf(a, keptOld), new: spansOf(b, keptNew) };
}

const partsOf = (text: string): string[] => text.match(/[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]/gu) ?? [];

function spansOf(parts: string[], kept: boolean[]): Span[] {
  const spans: Span[] = [];
  let at = 0;
  parts.forEach((part, index) => {
    const last = spans.at(-1);
    // A space between two changed words is one mark with them.
    const joins = kept[index] && /^\s+$/.test(part) && kept[index - 1] === false && kept[index + 1] === false;
    if (!kept[index] || joins) {
      if (last?.[1] === at) last[1] = at + part.length;
      else spans.push([at, at + part.length]);
    }
    at += part.length;
  });
  return spans;
}

/** The marks for all rows of a difference, by their place: a removed line with the added one below that is most like it. */
export function marksOf(rows: Row[]): Map<number, Span[]> {
  const marks = new Map<number, Span[]>();
  for (let at = 0; at < rows.length; ) {
    const removed = runFrom(rows, at, 'removed');
    const added = runFrom(rows, at + removed, 'added');
    let from = at + removed;
    const end = from + added;
    for (let one = at; one < at + removed && from < end; one++) {
      let found: { at: number; words: NonNullable<ReturnType<typeof wordsOf>>; left: number } | null = null;
      // Lines keep their order, so only the next few can be the one.
      for (let other = from; other < Math.min(from + 5, end); other++) {
        const words = wordsOf(seenOf(rows[one]!), seenOf(rows[other]!));
        if (!words) continue;
        const left = [...words.old, ...words.new].reduce((sum, [begin, stop]) => sum + stop - begin, 0);
        if (!found || left < found.left) found = { at: other, words, left };
      }
      if (!found) continue;
      marks.set(one, found.words.old);
      marks.set(found.at, found.words.new);
      from = found.at + 1;
    }
    at += Math.max(removed + added, 1);
  }
  return marks;
}

function runFrom(rows: Row[], from: number, kind: Row['kind']): number {
  let length = 0;
  while (rows[from + length]?.kind === kind) length++;
  return length;
}
