import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** So long after a hand has moved something it is still there. */
const rests = 1200;
const signs = ['pointermove', 'pointerdown', 'touchmove', 'wheel', 'keydown'] as const;

/** Nothing moves under a hand: while one points, scrolls or steps through the lines, what was shown last stays. `whose`: of another chat the new one comes at once. */
export function useStill<T>(value: T, whose: string, box: RefObject<HTMLElement | null>): T {
  const [isHeld, setHeld] = useState(false);
  const shown = useRef({ value, whose });
  if (!isHeld || shown.current.whose !== whose || shown.current.value === null) shown.current = { value, whose };
  useEffect(() => {
    const ends = new AbortController();
    let until = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const left = until - Date.now();
      timer = left > 0 ? setTimeout(look, left) : undefined;
      if (left <= 0) setHeld(false);
    };
    const hear = () => {
      until = Date.now() + rests;
      if (timer) return;
      setHeld(true);
      timer = setTimeout(look, rests);
    };
    for (const sign of signs) box.current?.addEventListener(sign, hear, { signal: ends.signal, passive: true });
    return () => {
      ends.abort();
      clearTimeout(timer);
    };
  }, [box]);
  return shown.current.value;
}

/**
 * What one reads stays where it is when something comes in above it. Not every browser does that by itself, so none does here (`overflow-anchor`).
 * Every line with `data-line` in the scroller can be the one that is held.
 */
export function useSteady(box: RefObject<HTMLElement | null>, changed: unknown): void {
  const held = useRef<{ line: Element; top: number } | null>(null);
  const take = () => {
    const it = box.current;
    if (!it || it.scrollTop <= 0) return void (held.current = null);
    const { top } = it.getBoundingClientRect();
    const line = [...it.querySelectorAll('[data-line]')].find((one) => one.getBoundingClientRect().bottom > top);
    held.current = line ? { line, top: line.getBoundingClientRect().top } : null;
  };
  useLayoutEffect(() => {
    const { line, top } = held.current ?? {};
    if (line?.isConnected) box.current!.scrollTop += line.getBoundingClientRect().top - top!;
  }, [changed, box]);
  // After every drawing: one may have opened a line, or chosen another agent.
  useLayoutEffect(take);
  useEffect(() => {
    const it = box.current;
    it?.addEventListener('scroll', take, { passive: true });
    return () => it?.removeEventListener('scroll', take);
  }, [box]);
}
