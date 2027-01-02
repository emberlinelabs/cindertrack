import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { pullsDown } from './pull-down.ts';
import { hide } from './tip.tsx';
import './over.css';

/**
 * Something small that opens from a button and lies over the page: a menu, a field. The browser keeps it in view, closes it when one presses
 * beside it and with Esc. What is in it is drawn only while it is open. `[data-first]` gets the focus: always, or when a key opened it.
 * `fills`: what is in it reaches to its edges, is a little wider, and rolls by itself.
 */
export function Over(props: { button: ReactNode; kind: 'menu' | 'dialog'; name?: string; focus: 'always' | 'by-key'; fills?: boolean; onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState<false | 'by-hand' | 'by-key'>(false);
  const place = useRef<HTMLSpanElement>(null);
  const over = useRef<HTMLDivElement>(null);
  // The press on the button that closes it comes first as a press beside it.
  const wasOpen = useRef(false);
  /** Closed, and still to be seen while it goes. */
  const isLeaving = useRef(false);
  const id = useId();
  const button = () => {
    const first = place.current!.firstElementChild as HTMLElement;
    // A button with a hint stands in the span of its tip.
    return first.matches('.tip-of') ? (first.firstElementChild as HTMLElement) : first;
  };

  useEffect(() => {
    const opens = button();
    opens.setAttribute('aria-haspopup', props.kind);
    opens.setAttribute('aria-expanded', String(Boolean(open)));
    if (open) opens.setAttribute('aria-controls', id);
    else opens.removeAttribute('aria-controls');
  });
  useEffect(() => {
    if (!open) return;
    hide();
    over.current!.showPopover();
    if (open === 'by-key' || props.focus === 'always') over.current!.querySelector<HTMLElement>('[data-first]')?.focus();
  }, [open, props.focus]);

  /** Called for again while it is on its way out. */
  const comeBack = () => {
    isLeaving.current = false;
    over.current!.removeAttribute('aria-hidden');
    over.current!.showPopover();
  };
  const close = () => {
    over.current?.hidePopover();
    button().focus({ preventScroll: true });
  };
  const isOpen = Boolean(open);
  useEffect(() => (isOpen ? pullsDown(over.current!, close) : undefined), [isOpen]);
  return (
    <span
      className="over-of"
      ref={place}
      onPointerDown={(event) => { if (button().contains(event.target as Node)) wasOpen.current = Boolean(open) && !isLeaving.current; }}
      onClick={(event) => {
        const it = button();
        if (!it.contains(event.target as Node) || it.getAttribute('aria-disabled') === 'true') return;
        if (isLeaving.current) {
          if (!wasOpen.current) comeBack();
        } else if (open) close();
        else if (!wasOpen.current) setOpen(event.detail === 0 ? 'by-key' : 'by-hand');
        wasOpen.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' || !button().contains(event.target as Node) || button().getAttribute('aria-disabled') === 'true') return;
        event.preventDefault();
        if (isLeaving.current) comeBack();
        if (open) over.current!.querySelector<HTMLElement>('[data-first]')?.focus();
        else setOpen('by-key');
      }}
    >
      {props.button}
      {open && (
        <div
          className="over" id={id} ref={over} popover="auto" data-by={open} data-fills={props.fills} role={props.kind} aria-label={props.name}
          // What is on its way out takes no second press.
          onBeforeToggle={(event) => { if (event.target === event.currentTarget) event.currentTarget.inert = event.newState === 'closed'; }}
          onToggle={(event) => {
            // One that opened out of this one says the same, and React hands it up.
            if (event.newState !== 'closed' || event.target !== event.currentTarget) return;
            // Safari gives a button no focus when it is pressed, so there is none it could give back.
            if (event.currentTarget.contains(document.activeElement) || document.activeElement === document.body) button().focus({ preventScroll: true });
            // It leaves as it came: what it holds stays until it is out of sight.
            const leaving = event.currentTarget.getAnimations?.() ?? [];
            if (leaving.length === 0) return setOpen(false);
            isLeaving.current = true;
            // `inert` says it to a screen reader, but not to every tool that finds things by their role.
            event.currentTarget.setAttribute('aria-hidden', 'true');
            void Promise.allSettled(leaving.map(({ finished }) => finished)).then(() => {
              if (!isLeaving.current) return;
              isLeaving.current = false;
              setOpen(false);
            });
          }}
          onKeyDown={(event) => { event.stopPropagation(); props.onKeyDown?.(event); }}
        >
          {props.children(close)}
        </div>
      )}
    </span>
  );
}
