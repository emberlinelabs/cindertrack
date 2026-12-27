import { useCallback, useSyncExternalStore } from 'react';

const kept = new Map<string, unknown>();
/** Says a key when what is kept under it is another. */
const changes = new EventTarget();

/** For whoever is no component. */
export function keep(key: string, value: unknown): void {
  kept.set(key, value);
  changes.dispatchEvent(new Event(key));
}

export const keptNow = <T>(key: string, first: T): T => (kept.has(key) ? (kept.get(key) as T) : first);

/** Like `useState`, but it stays when the screen is left or the layout changes, and is the same wherever `key` is used. Gone with the page. */
export function useKept<T>(key: string, first: T): [T, (next: T) => void] {
  const subscribe = useCallback((changed: () => void) => {
    changes.addEventListener(key, changed);
    return () => changes.removeEventListener(key, changed);
  }, [key]);
  const value = useSyncExternalStore(subscribe, () => kept.get(key));
  const set = useCallback((next: T) => keep(key, next), [key]);
  return [value === undefined ? first : (value as T), set];
}
