import { useEffect, useRef, useState, type ReactNode } from 'react';
import { hide } from './tip.tsx';
import './hover-card.css';

/** Resting on it for this long asks for the card; it waits this long for a hand that is on its way into it. */
const [rest, grace] = [450, 220];

/**
 * A look at what a name stands for, for whoever rests on it or comes to it by the keyboard. Unlike a tip one can go into it, read, select and press. A finger never
 * opens it, so it is never the only place for something.
 */
export function HoverCard({ card, children }: { card: () => ReactNode; children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const over = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const soon = (open: boolean, after: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(open), after);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!isOpen) return;
    hide();
    over.current!.showPopover();
    const leave = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    addEventListener('keydown', leave, { capture: true });
    return () => removeEventListener('keydown', leave, { capture: true });
  }, [isOpen]);
  return (
    <span
      className="hover-card-of"
      onPointerEnter={({ pointerType }) => { if (pointerType !== 'touch') soon(true, isOpen ? 0 : rest); }}
      onPointerLeave={() => soon(false, grace)}
      onFocus={({ target }) => { if (target.matches(':focus-visible')) soon(true, 0); }}
      onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) soon(false, 0); }}
    >
      {children}
      {isOpen && <div ref={over} className="over hover-card" popover="manual">{card()}</div>}
    </span>
  );
}
