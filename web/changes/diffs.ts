import type { FileDiff } from '../../protocol/git.ts';
import type { CodePiece } from '../parts/code-pieces.ts';
import { highlight } from '../parts/highlight.ts';
import { languageOf } from '../chat/links.ts';
import { rowsOf, seenOf, toOpen, type Opened, type Row } from './hunks.ts';
import { marksOf, type Span } from './words.ts';
import { stopOf } from './stuck.ts';

/** What is known of the difference of one file. Another object after each change. */
export interface Diff {
  /** Which version this is: `mark` of the list when it was asked for. */
  mark: string;
  isLoading: boolean;
  error: string | null;
  /** Null until it came. While a newer one is read the old one stays. */
  file: FileDiff | null;
  rows: Row[];
  /** Words that changed, by the place of the row. */
  marks: Map<number, Span[]>;
  /** The colours of a row, by its place; comes later than the words. */
  colours: (CodePiece[] | undefined)[] | null;
}
interface Kept extends Diff {
  opened: Opened[];
  end: number | null;
}

const atOnce = 4;
/** Above it neither words are marked nor colours looked for. */
const mostMarked = 6000;
export const nothing: Diff = { mark: '', isLoading: false, error: null, file: null, rows: [], marks: new Map(), colours: null };

export type Diffs = ReturnType<typeof createDiffs>;

/** The differences of the files of one list, asked for when they come near the eye, a few at a time. */
export function createDiffs(ask: { /** `end`: how many lines the new side has, when it is known. */ diff(path: string, from: string | null): Promise<{ file: FileDiff | null; end?: number | null }>; lines?(path: string, first: number, last: number): Promise<string[]> }) {
  const all = new Map<string, Kept>();
  const listeners = new Set<() => void>();
  /** Newest first: what one scrolled to counts more than what one passed. */
  let waiting: { path: string; from: string | null; mark: string }[] = [];
  let running = 0;
  let version = 0;

  function become(path: string, part: Partial<Kept>): void {
    all.set(path, { ...(all.get(path) ?? { ...nothing, opened: [], end: null }), ...part });
    version++;
    for (const listener of listeners) listener();
  }

  function lay(path: string): void {
    const { file, opened, end } = all.get(path)!;
    // Of a file that is new or gone as a whole nothing is hidden below; and where nobody can bring more, no row promises it.
    const isWhole = file!.how === 'new' || file!.how === 'delete';
    const rows = rowsOf(file!.hunks, opened, isWhole || !ask.lines ? 0 : end);
    become(path, { rows, marks: rows.length <= mostMarked ? marksOf(rows) : new Map(), colours: null });
    void colour(path, rows);
  }
  /** Before and after are read each for itself: a comment opened in one of them is not open in the other. */
  async function colour(path: string, rows: Row[]): Promise<void> {
    if (rows.length > mostMarked) return;
    const sides = (['old', 'new'] as const).map((side) => rows.flatMap((row, at) => (row.kind !== 'hidden' && (side === 'old' ? row.kind === 'removed' || row.kind === 'kept' : row.kind !== 'removed') ? [{ at, text: seenOf(row) }] : [])));
    const language = languageOf(path);
    const [old, now] = await Promise.all(sides.map((lines) => highlight(lines.map(({ text }) => text).join('\n'), language)));
    if (all.get(path)?.rows !== rows || (!old && !now)) return;
    const colours: (CodePiece[] | undefined)[] = [];
    sides[0]!.forEach(({ at }, n) => (colours[at] = old?.[n]));
    sides[1]!.forEach(({ at }, n) => (colours[at] = now?.[n]));
    become(path, { colours });
  }

  function next(): void {
    for (; running < atOnce && waiting.length > 0; ) {
      const { path, from, mark } = waiting.shift()!;
      running++;
      become(path, { isLoading: true, mark, error: null });
      ask.diff(path, from).then(
        ({ file, end = null }) => {
          if (all.get(path)?.mark !== mark) return;
          become(path, { isLoading: false, file, opened: [], end });
          if (file) lay(path);
        },
        (error: Error) => all.get(path)?.mark === mark && become(path, { isLoading: false, error: stopOf(error).text }),
      ).finally(() => {
        running--;
        next();
      });
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    of: (path: string): Diff => all.get(path) ?? nothing,
    /** It is seen, or nearly. Does nothing when it is there in this version or on its way. */
    want(path: string, from: string | null, mark: string): void {
      if (all.get(path)?.mark === mark || waiting.some((one) => one.path === path && one.mark === mark)) return;
      waiting = [{ path, from, mark }, ...waiting.filter((one) => one.path !== path)].slice(0, 12);
      // Not while somebody draws.
      queueMicrotask(next);
    },
    again(path: string): void {
      const { mark } = all.get(path) ?? nothing;
      all.set(path, { ...(all.get(path) as Kept), mark: '' });
      this.want(path, all.get(path)?.file?.from ?? null, mark);
    },
    /** Whether hidden lines can be opened here. */
    canOpen: ask.lines !== undefined,
    async open(path: string, row: Row & { kind: 'hidden' }, side: 'above' | 'below' | 'all'): Promise<void> {
      const { first, last } = toOpen(row, side);
      const { mark } = all.get(path)!;
      const lines = await ask.lines!(path, first, last);
      const now = all.get(path)!;
      // It has changed meanwhile, and the numbers mean other lines.
      if (now.mark !== mark) return;
      const end = lines.length < last - first + 1 ? first + lines.length - 1 : now.end;
      all.set(path, { ...now, opened: [...now.opened, { first, lines }], end });
      lay(path);
    },
  };
}

/** One line of the list of all differences, whatever it shows. */
export type Flat = { key: string; path: string } & (
  | { is: 'file' | 'wait' | 'picture' }
  | { is: 'said'; text: string; again?: boolean }
  /** `left` and `right`: places in the rows of the file. In one column only `left` is set. */
  | { is: 'line'; left: number | null; right: number | null }
  | { is: 'hidden'; at: number }
  /** `isLost`: its line is not here any more. */
  | { is: 'note'; note: string; isLost: boolean }
);

/** Rows beside each other: what was removed with what was added in its place. */
export function pairsOf(rows: Row[]): { left: number | null; right: number | null; hidden?: boolean }[] {
  const pairs: { left: number | null; right: number | null; hidden?: boolean }[] = [];
  for (let at = 0; at < rows.length; ) {
    const row = rows[at]!;
    if (row.kind === 'hidden' || row.kind === 'kept') {
      pairs.push(row.kind === 'hidden' ? { left: at, right: at, hidden: true } : { left: at, right: at });
      at++;
      continue;
    }
    let removed = at;
    while (rows[removed]?.kind === 'removed') removed++;
    let added = removed;
    while (rows[added]?.kind === 'added') added++;
    for (let n = 0; n < Math.max(removed - at, added - removed); n++) pairs.push({ left: at + n < removed ? at + n : null, right: removed + n < added ? removed + n : null });
    at = added;
  }
  return pairs;
}
