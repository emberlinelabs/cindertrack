import { useSyncExternalStore } from 'react';

/** Something a person says about a line or some lines, on one side of a difference. */
export interface Remark {
  id: string;
  path: string;
  side: 'old' | 'new';
  first: number;
  last: number;
  text: string;
  /** What stood in the last of these lines: the file goes on changing, and then another line has its number. Missing in those from before this was kept. */
  code?: string;
}

const storedAs = (folder: string) => `cindertrack.remarks.${folder}`;

/** What is kept in this browser for a folder: read once, written at every change, the same wherever it is used. */
function shelf<T>(key: (folder: string) => string, first: T) {
  const known = new Map<string, T>();
  const listeners = new Set<() => void>();
  const read = (folder: string): T => {
    if (!known.has(folder)) {
      try {
        known.set(folder, (JSON.parse(localStorage.getItem(key(folder)) ?? 'null') as T | null) ?? first);
      } catch {
        known.set(folder, first);
      }
    }
    return known.get(folder)!;
  };
  return {
    read,
    write(folder: string, next: T): void {
      known.set(folder, next);
      try {
        localStorage.setItem(key(folder), JSON.stringify(next));
      } catch {
        // Full or forbidden: then it lives as long as the page.
      }
      for (const listener of listeners) listener();
    },
    use: (folder: string): T =>
      useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }, () => read(folder)),
  };
}

const remarks = shelf<Remark[]>(storedAs, []);
export const useRemarks = remarks.use;
export const setRemarks = (folder: string, change: (now: Remark[]) => Remark[]): void => remarks.write(folder, change(remarks.read(folder)));

/** The version of each file that was looked at: with another one it counts as not seen. */
const seen = shelf<Record<string, string>>((folder) => `cindertrack.seen.${folder}`, {});
export const useSeen = seen.use;
export function setSeen(folder: string, path: string, mark: string | null, listed: { path: string }[]): void {
  const { [path]: _, ...others } = seen.read(folder);
  // Files that are not in the list any more are forgotten, or it would grow for ever.
  const here = new Set(listed.map((file) => file.path));
  const left = Object.fromEntries(Object.entries(others).filter(([name]) => here.has(name)));
  seen.write(folder, mark === null ? left : { ...left, [path]: mark });
}

/** The sentence a person typed for a commit. It survives closing and reopening. */
const messages = shelf<string>((folder) => `cindertrack.commit.${folder}`, '');
export const messageOf = messages.read;
export const useMessage = messages.use;
export const setMessage = messages.write;

/** Remarks as the chat gets them, each with where it stands and the last line it is about. `old`: how a line of before is called. */
export const wordsOf = (some: Remark[], old: string): string =>
  some
    .filter(({ text }) => text.trim())
    .map(({ path, side, first, last, text, code }) => `${path}:${first}${last > first ? `-${last}` : ''}${side === 'old' ? ` (${old})` : ''}\n${code?.trim() ? `> ${code.trim().slice(0, 200)}\n` : ''}${text.trim()}`)
    .join('\n\n');
