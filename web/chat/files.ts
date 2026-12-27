import type { FileChange } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';

/** What became of one file in a turn. `added` and `removed` are null when one of its changes could not be counted. */
export interface ChangedFile {
  path: string;
  how: FileChange['how'];
  from?: string;
  added: number | null;
  removed: number | null;
  /** In the order they were made. */
  diffs: string[];
}

const sum = (a: number | null, b: number | null | undefined) => (a === null || b === null || b === undefined ? null : a + b);

/** Each file once, with what all changes together came to. One that was made and deleted again is not there. */
export function filesOf(changes: FileChange[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const change of changes) {
    const { path, from, diff } = change;
    const source = change.how === 'move' && from !== undefined ? from : path;
    const known = files.get(source);
    files.delete(source);
    if (known?.how === 'new' && change.how === 'delete') continue;
    const how = known ? howOf(known.how, change.how) : change.how;
    const origin = known?.from ?? (change.how === 'move' ? from : undefined);
    files.set(path, {
      path,
      how,
      ...(how === 'move' && origin !== undefined && { from: origin }),
      added: sum(known ? known.added : 0, change.added),
      removed: sum(known ? known.removed : 0, change.removed),
      diffs: [...(known?.diffs ?? []), ...(diff === undefined ? [] : [diff])],
    });
  }
  return [...files.values()];
}

function howOf(before: FileChange['how'], now: FileChange['how']): FileChange['how'] {
  if (before === 'new' || now === 'delete') return before === 'new' ? 'new' : 'delete';
  if (before === 'delete') return 'edit';
  return now === 'move' ? 'move' : before;
}

/** Null when a file could not be counted: then no total is said. */
export function linesOf(files: ChangedFile[]): { added: number; removed: number } | null {
  const added = files.reduce<number | null>((all, file) => sum(all, file.added), 0);
  const removed = files.reduce<number | null>((all, file) => sum(all, file.removed), 0);
  return added === null || removed === null ? null : { added, removed };
}

/** With the numbers the core found in the folder once the turn was over: a line that was written and taken back again is in none of them. Behind them those a command changed. */
export function netOf(files: ChangedFile[], counts: NonNullable<ItemOf<'turn'>['body']['counts']> = []): ChangedFile[] {
  const isOf = (file: ChangedFile, path: string) => path === file.path || path.endsWith(`/${file.path}`);
  return [
    ...files.map((file) => {
      const net = counts.find(({ path }) => isOf(file, path));
      return net ? { ...file, added: net.added, removed: net.removed } : file;
    }),
    ...counts.flatMap(({ path, how, added, removed }) => (how && !files.some((file) => isOf(file, path)) ? [{ path, how, added, removed, diffs: [] }] : [])),
  ];
}
