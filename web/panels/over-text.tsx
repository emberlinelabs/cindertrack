import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useOnScreen } from '../live/on-screen.ts';
import './over-text.css';

const gap = 6;
const side = 8;

/** A few acts under what was selected or pressed, at a place of the window. `onLeave`: Esc, or a press beside it. Focus stays where it is. */
export function OverText({ x, y, name, onLeave, children }: { x: number; y: number; name: string; onLeave?: () => void; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => bar.current!.showPopover(), []);
  useLayoutEffect(() => {
    const { style, offsetWidth: width, offsetHeight: height } = bar.current!;
    const start = Math.max(side, Math.min(x - 2 * side, innerWidth - width - side));
    // The keyboard of a phone lies over the page without making it smaller.
    const end = window.visualViewport ? visualViewport!.offsetTop + visualViewport!.height : innerHeight;
    const above = y + gap + height + side > end;
    style.translate = `${start}px ${above ? Math.max(side, y - height - 28) : y + gap}px`;
  }, [x, y]);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!onLeave || !isOnScreen) return;
    const over = new AbortController();
    const { signal } = over;
    addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onLeave();
    }, { capture: true, signal });
    addEventListener('pointerdown', ({ target }) => {
      if (!bar.current?.contains(target as Node)) onLeave();
    }, { capture: true, signal });
    return () => over.abort();
  }, [onLeave, isOnScreen]);
  return (
    // Pressed without taking the focus, and with it the selection, away.
    <div className="over-text" ref={bar} popover="manual" role="toolbar" aria-label={name} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}>
      {children}
    </div>
  );
}
