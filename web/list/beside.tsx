import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { pullsDown } from '../parts/pull-down.ts';
import './chat-menu.css';

/** Lies beside the button of the menu, and gives the focus back to it. */
export function Beside({ name, onClose, onKeyDown, children }: { name: string; onClose: () => void; onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  const over = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const it = over.current!;
    it.showPopover();
    it.querySelector<HTMLElement>('[data-first]')?.focus();
    return pullsDown(it, () => it.hidePopover());
  }, []);
  return (
    <div
      className="over beside" ref={over} popover="auto" role="dialog" aria-label={name}
      onKeyDown={(event) => { event.stopPropagation(); onKeyDown?.(event); }}
      onToggle={(event) => {
        if (event.newState !== 'closed') return;
        if (event.currentTarget.contains(document.activeElement) || document.activeElement === document.body) {
          event.currentTarget.parentElement?.querySelector('button')?.focus({ preventScroll: true });
        }
        onClose();
      }}
    >
      {children}
    </div>
  );
}
