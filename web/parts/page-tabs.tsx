import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import './goes-on.css';
import { showOpen } from './open-in-sight.ts';
import './page-tabs.css';

export interface PageTab { href: string; label: string; lead?: ReactNode; isOpen: boolean }

/** The page a tab leads to is drawn anew, its tabs too: then the open one has the focus, as the one that was pressed had. */
let hadFocus = false;

/** The parts of one page that have addresses of their own. `onOpen`: instead of the step a link is. */
export function PageTabs({ name, tabs, onOpen }: { name: string; tabs: PageTab[]; onOpen?: (href: string) => void }) {
  const row = useRef<HTMLElement>(null);
  const open = tabs.find(({ isOpen }) => isOpen)?.href;
  useEffect(() => {
    // On a phone the open one may stand past the edge.
    showOpen(row.current!);
    const one = row.current!.querySelector<HTMLElement>('[aria-current]');
    if (hadFocus) one?.focus({ preventScroll: true });
    hadFocus = false;
  }, [open, tabs.length]);
  const press = (event: MouseEvent, { href, isOpen }: PageTab) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    hadFocus = !isOpen;
    if (!onOpen) return;
    event.preventDefault();
    onOpen(href);
  };
  return (
    <nav ref={row} className="page-tabs goes-on" aria-label={name}>
      {tabs.map((tab) => <a key={tab.href} href={tab.href} aria-current={tab.isOpen ? 'page' : undefined} onClick={(event) => press(event, tab)}>{tab.lead}{tab.label}</a>)}
    </nav>
  );
}
