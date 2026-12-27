import type { Entry } from '../../protocol/files.ts';

interface Folder {
  /** Null: never read. While it is read again the old ones stay. */
  entries: Entry[] | null;
  /** All there are, shown or not. */
  count: number;
  reading: boolean;
  error: string | null;
}

/** Folders and files as a person has them open. '' is the project itself, which is always open. Nothing here is changed, only made anew. */
export interface Tree {
  open: ReadonlySet<string>;
  folders: ReadonlyMap<string, Folder>;
  /** The row the keyboard stands on, by its `key`. */
  at: string | null;
}

interface Place {
  key: string;
  depth: number;
}
export type Row = Place &
  (
    | { is: 'entry'; entry: Entry; /** Null: not a folder. */ isOpen: boolean | null; place: number; of: number }
    | { is: 'reading' | 'empty'; folder: string }
    | { is: 'failed'; folder: string; text: string }
    | { is: 'more'; folder: string; from: number; left: number }
  );

/** What a key asks for besides moving. `keep`: open for good, not just for a look. */
export type Act = { open: string; keep: boolean } | { more: string; from: number } | { again: string };

export const newTree = (open: Iterable<string> = []): Tree => ({ open: new Set(open), folders: new Map(), at: null });

const inside = (folder: string, path: string) => folder === '' || path.startsWith(`${folder}/`);
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function withFolder(tree: Tree, path: string, part: Partial<Folder>): Tree {
  const before = tree.folders.get(path) ?? { entries: null, count: 0, reading: false, error: null };
  return { ...tree, folders: new Map(tree.folders).set(path, { ...before, ...part }) };
}

/** Also asks again for one that could not be read. */
export function open(tree: Tree, path: string): Tree {
  const folders = new Map(tree.folders);
  if (folders.get(path)?.error) folders.delete(path);
  return { ...tree, open: new Set(tree.open).add(path), folders };
}

export function close(tree: Tree, path: string): Tree {
  const left = new Set(tree.open);
  left.delete(path);
  return { ...tree, open: left, at: tree.at !== null && inside(path, tree.at) ? path : tree.at };
}

export function closeAll(tree: Tree): Tree {
  return { ...tree, open: new Set(), at: tree.at?.split('/')[0] ?? null };
}

/** Opens the way to a file and stands on it. To be called when the file is opened, not again after: a folder folded since stays so. */
export function reveal(tree: Tree, path: string): Tree {
  let next = tree;
  for (let folder = parentOf(path); folder !== ''; folder = parentOf(folder)) if (!next.open.has(folder)) next = open(next, folder);
  return { ...next, open: new Set([...next.open].sort()), at: path };
}

/** The open folders that can be seen, from the top. */
export function seen(tree: Tree, folder = ''): string[] {
  const entries = tree.folders.get(folder)?.entries ?? [];
  return [folder, ...entries.filter(({ kind, path }) => kind === 'folder' && tree.open.has(path)).flatMap(({ path }) => seen(tree, path))];
}

/** The folders to be asked for now. */
export const toRead = (tree: Tree): string[] => seen(tree).filter((path) => !tree.folders.has(path));

export const reading = (tree: Tree, path: string): Tree => withFolder(tree, path, { reading: true, error: null });

/** Everything that is seen is to be read anew, but for what could not be read. Ask for as many entries as a folder shows now. */
export function refresh(tree: Tree): [asked: string[], tree: Tree] {
  const asked = seen(tree).filter((path) => !tree.folders.get(path)?.error);
  return [asked, asked.reduce(reading, tree)];
}

export function failed(tree: Tree, path: string, text: string): Tree {
  return withFolder(tree, path, { entries: null, count: 0, reading: false, error: text });
}

/** What the core said of a folder; with `from` a further part of it. What was open below stays open, also when it comes back later. */
export function put(tree: Tree, path: string, part: { count: number; entries: Entry[] }, from = 0): Tree {
  const old = tree.folders.get(path)?.entries ?? [];
  // By the way it was reached: through a link inside, the core names each file by its real place, and it would stand here twice.
  const fresh = part.entries.map((entry) => ({ ...entry, path: path === '' ? entry.name : `${path}/${entry.name}` }));
  const entries = [...old.slice(0, from), ...fresh];
  const next = withFolder(tree, path, { entries, count: part.count, reading: false, error: null });

  const there = new Set(entries.map((entry) => entry.path));
  const gone = old.filter((entry) => !there.has(entry.path));
  const folders = new Map(next.folders);
  for (const { path: lost } of gone) for (const one of folders.keys()) if (one === lost || inside(lost, one)) folders.delete(one);
  return { ...next, folders, at: handOver(tree, { ...next, folders }) };
}

/** Where the keyboard stands when its row is gone: on the next one of that folder, the one before, or the folder. */
function handOver(before: Tree, after: Tree): string | null {
  const rows = rowsOf(before);
  const keys = new Set(rowsOf(after).map((row) => row.key));
  let at = before.at;
  // A file that is shown before its folders were read has no row yet.
  if (at === null || keys.has(at) || !rows.some((row) => row.key === at)) return at;
  for (; at !== ''; at = parentOf(at)) {
    if (keys.has(at)) return at;
    const folder = parentOf(at);
    const beside = rows.flatMap((row) => (row.is === 'entry' && parentOf(row.key) === folder ? [row.key] : []));
    const place = beside.indexOf(at);
    const found = beside.slice(place + 1).find((key) => keys.has(key)) ?? beside.slice(0, Math.max(0, place)).findLast((key) => keys.has(key));
    if (found) return found;
  }
  return null;
}

/** Everything that can be seen, line by line. */
export function rowsOf(tree: Tree, folder = '', depth = 0): Row[] {
  const known = tree.folders.get(folder);
  // No path holds two slashes: these keys are no file's.
  if (known?.error) return [{ is: 'failed', key: `${folder}//failed`, folder, depth, text: known.error }];
  if (!known?.entries) return [{ is: 'reading', key: `${folder}//reading`, folder, depth }];
  if (known.count === 0) return [{ is: 'empty', key: `${folder}//empty`, folder, depth }];
  const rows = known.entries.flatMap((entry, index): Row[] => {
    const isOpen = entry.kind === 'folder' ? tree.open.has(entry.path) : null;
    const row: Row = { is: 'entry', key: entry.path, entry, depth, isOpen, place: index + 1, of: known.count };
    return isOpen ? [row, ...rowsOf(tree, entry.path, depth + 1)] : [row];
  });
  const from = known.entries.length;
  return from < known.count ? [...rows, { is: 'more', key: `${folder}//more`, folder, depth, from, left: known.count - from }] : rows;
}

/** One key pressed in the list; null when it means nothing here. */
export function moveBy(tree: Tree, key: string): { tree: Tree; act?: Act } | null {
  const rows = rowsOf(tree).filter((row) => row.is !== 'reading' && row.is !== 'empty');
  const index = rows.findIndex((row) => row.key === tree.at);
  const row = rows[index];
  const to = (one: Row | undefined) => ({ tree: { ...tree, at: one?.key ?? tree.at } });
  const isFolder = row?.is === 'entry' && row.isOpen !== null;

  switch (key) {
    case 'ArrowDown':
      return to(rows[Math.min(index + 1, rows.length - 1)]);
    case 'ArrowUp':
      return to(rows[Math.max(index - 1, 0)]);
    case 'Home':
      return to(rows[0]);
    case 'End':
      return to(rows.at(-1));
    case 'ArrowRight':
      if (!row || !isFolder) return to(row);
      if (!row.isOpen) return { tree: open(tree, row.key) };
      return to(rows[index + 1]?.depth === row.depth + 1 ? rows[index + 1] : row);
    case 'ArrowLeft':
      if (!row) return to(row);
      if (isFolder && row.isOpen) return { tree: close(tree, row.key) };
      return to(rows.slice(0, index).findLast((one) => one.depth < row.depth) ?? row);
    case 'Enter':
    case ' ':
      if (!row || row.is === 'reading' || row.is === 'empty') return to(row);
      if (row.is === 'more') return { tree, act: { more: row.folder, from: row.from } };
      if (row.is === 'failed') return { tree, act: { again: row.folder } };
      if (isFolder) return { tree: row.isOpen ? close(tree, row.key) : open(tree, row.key) };
      return { tree, act: { open: row.key, keep: key === 'Enter' } };
  }
  if ([...key].length !== 1) return null;
  const begins = (one: Row) => one.is === 'entry' && plain(one.entry.name).startsWith(plain(key));
  return to([...rows.slice(index + 1), ...rows.slice(0, index + 1)].find(begins));
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd');
