import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Items, move, type MenuItem } from './menu.tsx';
import { pullsDown } from './pull-down.ts';
import './context-menu.css';

interface Asked { items: (MenuItem | 'line')[]; x: number; y: number; isByKey: boolean }

/**
 * The menu of what lies under the pointer, by its other button or the key for it; the same as behind its three dots. `itemsAt`: what it holds there; null leaves
 * the press to the browser. `menu` is drawn within what hears the press, so that nothing comes to stand around that: how it is laid out may hang on its place.
 * shortcut: an iPhone tells nobody of a finger that rests, and has the dots; `list/chat-line.tsx` shows how once more need it.
 */
export function useContextMenu(name: string, itemsAt: (target: Element) => (MenuItem | 'line')[] | null): { onContextMenu: (event: MouseEvent) => void; menu: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null);
  const over = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  /** The press that is still down; another one, or the end of the page, calls off what would come of it. */
  const press = useRef<AbortController>(undefined);
  useEffect(() => () => press.current?.abort(), []);
  useEffect(() => {
    if (!asked) return;
    const it = over.current!;
    if (!it.contains(document.activeElement)) before.current = document.activeElement as HTMLElement | null;
    if (!it.matches(':popover-open')) it.showPopover();
    // It opens at the pointer and stays whole within the window.
    const { width, height } = it.getBoundingClientRect();
    const isRtl = document.documentElement.dir === 'rtl';
    const start = isRtl ? innerWidth - asked.x : asked.x;
    it.style.setProperty('--at-x', `${Math.max(8, Math.min(start, innerWidth - width - 8))}px`);
    it.style.setProperty('--at-y', `${Math.max(8, asked.y + height > innerHeight - 8 ? asked.y - height : asked.y)}px`);
    ((asked.isByKey && it.querySelector<HTMLElement>('[role^="menuitem"]')) || it).focus({ preventScroll: true });
    return pullsDown(it, () => it.hidePopover());
  }, [asked]);
  const onContextMenu = (event: MouseEvent) => {
    if (over.current?.contains(event.target as Node)) return void event.preventDefault();
    const items = itemsAt(event.target as Element);
    if (!items) return;
    event.preventDefault();
    const { clientX: x, clientY: y, buttons } = event.nativeEvent;
    const isByKey = x === 0 && y === 0;
    const next = { items, x, y, isByKey };
    if (isByKey) {
      // The key knows no place: it opens under the line it is for.
      const target = event.target as Element;
      const { left, right, bottom } = (document.getElementById(target.getAttribute('aria-activedescendant') ?? '') ?? target).getBoundingClientRect();
      Object.assign(next, { x: document.documentElement.dir === 'rtl' ? right : left, y: bottom });
    }
    press.current?.abort();
    // A menu that is there before the button or the finger is let go is closed by the end of the same press.
    if (buttons === 0 && (event.nativeEvent as PointerEvent).pointerType !== 'touch') return void setAsked(next);
    const { signal } = (press.current = new AbortController());
    addEventListener('pointerup', () => { press.current!.abort(); setTimeout(() => setAsked(next)); }, { signal });
    addEventListener('pointercancel', () => press.current!.abort(), { signal });
  };
  const menu = asked && (
    <div
      ref={over} className="over context-menu" popover="auto" role="menu" aria-label={name} tabIndex={-1} onKeyDown={(event) => { event.stopPropagation(); move(event, false); }}
      onToggle={(event) => {
        if (event.newState !== 'closed' || event.target !== event.currentTarget) return;
        if (event.currentTarget.contains(document.activeElement) || document.activeElement === document.body) before.current?.focus({ preventScroll: true });
        setAsked(null);
      }}
    >
      <Items items={asked.items} find={false} close={() => over.current?.hidePopover()} />
    </div>
  );
  return { onContextMenu, menu };
}
