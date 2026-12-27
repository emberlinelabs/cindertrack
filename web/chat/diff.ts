import { visible } from '../../protocol/visible.ts';

export interface DiffLine {
  kind: 'same' | 'plus' | 'minus';
  /** Its number in the file before (`minus`) or after. */
  at: number;
  /** With every sign it has: only for the eye. */
  text: string;
  /** What changed inside the line, from letter to letter. */
  changed?: [from: number, to: number];
}
/** So many unchanged lines are not here. */
export type DiffRow = DiffLine | { kind: 'skip'; count: number };

/** Reads the unified diff of one file, as it stands in an act, without file headers. */
export function readDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let [old, now] = [1, 1];
  let block: { minus: DiffLine[]; plus: DiffLine[] } = { minus: [], plus: [] };
  const endBlock = () => {
    if (block.minus.length === block.plus.length) block.minus.forEach((line, index) => compare(line, block.plus[index]!));
    block = { minus: [], plus: [] };
  };
  for (const line of diff.replace(/\n$/, '').split('\n')) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      endBlock();
      const [, from, to] = hunk.map(Number) as [number, number, number];
      // An empty side stands at 0.
      const count = Math.max(from, 1) - old;
      if (count > 0) rows.push({ kind: 'skip', count });
      [old, now] = [Math.max(from, 1), Math.max(to, 1)];
      continue;
    }
    // "\ No newline at end of file"
    if (line.startsWith('\\')) continue;
    const text = visible(line.slice(1));
    if (line.startsWith('-')) {
      if (block.plus.length > 0) endBlock();
      const row: DiffLine = { kind: 'minus', at: old++, text };
      block.minus.push(row);
      rows.push(row);
    } else if (line.startsWith('+')) {
      const row: DiffLine = { kind: 'plus', at: now++, text };
      block.plus.push(row);
      rows.push(row);
    } else {
      endBlock();
      old++;
      rows.push({ kind: 'same', at: now++, text });
    }
  }
  endBlock();
  return rows;
}

const isLetter = (sign: string | undefined) => sign !== undefined && /[\p{L}\p{N}_]/u.test(sign);

/** Marks what differs, by whole words, when enough of the line stayed for that to say something. */
function compare(before: DiffLine, after: DiffLine): void {
  const [a, b] = [before.text, after.text];
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  let end = 0;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  while (start > 0 && isLetter(a[start - 1]) && (isLetter(a[start]) || isLetter(b[start]))) start--;
  while (end > 0 && isLetter(a[a.length - end]) && (isLetter(a[a.length - end - 1]) || isLetter(b[b.length - end - 1]))) end--;
  const shared = a.slice(0, start).trim().length + end;
  if (shared < 0.3 * Math.max(a.trim().length, b.trim().length)) return;
  if (a.length - end > start) before.changed = [start, a.length - end];
  if (b.length - end > start) after.changed = [start, b.length - end];
}
