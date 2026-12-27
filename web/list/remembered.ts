import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const kept = new Map<string, unknown>();

function read<T>(key: string, first: T): T {
  if (!kept.has(key)) {
    let value: unknown;
    try {
      value = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      // Written by something else, or forbidden: then it begins anew.
    }
    kept.set(key, value ?? first);
  }
  return kept.get(key) as T;
}

/** Outlives a reload, on this device: how the person has set the list. */
export function useRemembered<T>(name: string, first: T): [T, (next: T | ((old: T) => T)) => void] {
  const key = `cindertrack.${name}`;
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => read(key, first),
  );
  return [
    value,
    (given) => {
      const next = given instanceof Function ? given(read(key, first)) : given;
      kept.set(key, next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Full or forbidden: then it lives as long as the page.
      }
      for (const listener of listeners) listener();
    },
  ];
}
export const forgetAll = (): void => kept.clear();
