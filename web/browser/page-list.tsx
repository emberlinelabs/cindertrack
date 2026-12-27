import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { toScreen, type View } from './point.ts';
import type { List } from './windows-here.ts';
import './page-list.css';

const side = 8;

/** A list of the page, drawn here because Chrome draws it outside of the picture. */
export function PageList({ list, view, name, onChoose, onClose }: { list: List; view: View; name: string; onChoose: (index: number) => void; onClose: () => void }) {
  const over = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const it = over.current!;
    const box = it.parentElement!.getBoundingClientRect();
    const place = toScreen(view, list.place);
    const [left, top, bottom] = [box.left + place.x, box.top + place.y, box.top + place.y + place.height];
    it.showPopover();
    const start = Math.max(side, Math.min(left, innerWidth - it.offsetWidth - side));
    const isAbove = bottom + it.offsetHeight + side > innerHeight && top > innerHeight - bottom;
    it.style.translate = `${start}px ${isAbove ? Math.max(side, top - it.offsetHeight - 2) : bottom + 2}px`;
    (it.querySelector<HTMLElement>('[aria-selected="true"]') ?? it.querySelector<HTMLElement>('[role="option"]'))?.focus();
  }, [list]);
  return (
    <div
      className="page-list" ref={over} popover="auto" role="listbox" aria-label={name} onToggle={(event) => event.newState === 'closed' && onClose()}
      onKeyDown={(event) => {
        event.stopPropagation();
        const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)')];
        const now = all.indexOf(document.activeElement as HTMLElement);
        const next = { ArrowDown: all[now + 1], ArrowUp: all[now - 1], Home: all[0], End: all.at(-1) }[event.key];
        next?.focus();
        if (next || event.key.startsWith('Arrow')) event.preventDefault();
      }}
    >
      {list.lines.map(({ text, off }, index) => (
        <button key={index} type="button" role="option" tabIndex={-1} aria-selected={index === list.at} disabled={off} onClick={() => onChoose(index)}>
          <span className="lead">{index === list.at && <Check />}</span><bdi>{text}</bdi>
        </button>
      ))}
    </div>
  );
}
