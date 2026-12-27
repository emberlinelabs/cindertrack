import { useCallback, useState } from 'react';

/** Whether the page itself is so wide, wherever it stands. */
export function useIsWide(least: number): [boolean, (element: HTMLElement | null) => (() => void) | undefined] {
  const [isWide, setWide] = useState(false);
  const watch = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const watcher = new ResizeObserver(([entry]) => setWide(entry!.contentRect.width >= least));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [least]);
  return [isWide, watch];
}
