import { useSyncExternalStore } from 'react';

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

/** Draws again only when what `read` makes of the time is another text or number, not every second. */
export function useClock<T extends string | number | boolean>(read: (now: number) => T): T {
  return useSyncExternalStore(subscribe, () => read(now));
}
