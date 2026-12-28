import { useSyncExternalStore } from 'react';
import { useOnScreen } from '../live/on-screen.ts';

const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

function tick(): void {
  now = Date.now();
  for (const listener of listeners) listener();
}

/** One clock for all lines, and none while nobody sees the page. */
function wind(): void {
  clearInterval(timer);
  timer = listeners.size > 0 && document.visibilityState === 'visible' ? setInterval(tick, 1000) : undefined;
}
function onVisible(): void {
  if (document.visibilityState === 'visible') tick();
  wind();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    now = Date.now();
    document.addEventListener('visibilitychange', onVisible);
    wind();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener('visibilitychange', onVisible);
    wind();
  };
}

const never = () => () => {};
/** Draws again only when what `read` makes of the time is another text or number, not every second. It stands still in a panel nobody sees. */
export function useClock<T extends string | number | boolean>(read: (now: number) => T): T {
  return useSyncExternalStore(useOnScreen() ? subscribe : never, () => read(now));
}
