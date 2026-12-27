import { useCallback, useState } from 'react';

/** Like `useState`, for what this device keeps: how wide an area was dragged, whether the panel stands open. */
export function useDevice<T>(name: string, first: T): [T, (next: T) => void] {
  const key = `cindertrack.${name}`;
  const [value, setValue] = useState<T>(() => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? first;
    } catch {
      return first;
    }
  });
  const set = useCallback((next: T) => {
    setValue(next);
    try {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Full or forbidden: then it holds as long as the page.
    }
  }, [key]);
  return [value, set];
}
