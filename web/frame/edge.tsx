import { useRef, type RefObject } from 'react';
import './edge.css';

interface EdgeProps {
  name: string;
  /** The area it makes wider or narrower, and at which side of it the edge is. */
  area: 'list' | 'panel';
  app: RefObject<HTMLDivElement | null>;
  /** Null gives it back its first width. */
  onWidth: (width: number | null) => void;
}

/** Between two areas: dragged, or moved by the arrows; pressed twice, everything is as it was. */
export function Edge({ name, area, app, onWidth }: EdgeProps) {
  const from = useRef<{ x: number; width: number; now: number; before: string } | null>(null);
  // Those of the chats one was at before are kept there too, unseen and without a width.
  const widthNow = () => app.current!.querySelector<HTMLElement>(`:scope > .${area}:not([hidden])`)!.getBoundingClientRect().width;
  /** To the right is wider for the list, and in a language that runs the other way for the panel. */
  const side = () => (area === 'list' ? 1 : -1) * (getComputedStyle(app.current!).direction === 'rtl' ? -1 : 1);
  const end = (isKept: boolean) => {
    const drag = from.current;
    from.current = null;
    if (!drag) return;
    delete app.current!.dataset.dragged;
    const width = widthNow();
    const isMoved = isKept && drag.now !== drag.width;
    // What stands there now, and not how far beyond the last width the hand went.
    app.current!.style.setProperty(`--own-${area}`, isMoved ? `${width}px` : drag.before);
    if (isMoved) onWidth(width);
  };
  return (
    <div
      className="edge" data-area={area} role="separator" aria-orientation="vertical" aria-label={name} tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || from.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const width = widthNow();
        from.current = { x: event.clientX, width, now: width, before: app.current!.style.getPropertyValue(`--own-${area}`) };
        app.current!.dataset.dragged = '';
      }}
      onPointerMove={(event) => {
        if (!from.current) return;
        // Straight to the style: nothing has to be drawn anew by React while it is dragged.
        from.current.now = Math.round(from.current.width + (event.clientX - from.current.x) * side());
        app.current!.style.setProperty(`--own-${area}`, `${from.current.now}px`);
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0;
        if (step) onWidth(Math.round(widthNow() + step * side()));
        else if (event.key === 'Enter') onWidth(null);
        else return;
        event.preventDefault();
      }}
    />
  );
}
