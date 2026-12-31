import { ChevronRight } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { unfold } from './glide.ts';
import './fold.css';

/** Something that is over, in one line, until one wants to see it. What is in it is drawn only while it is open. */
export function Fold({ name, sum, open, onOpen, children }: { name: ReactNode; sum?: ReactNode; open: boolean; onOpen: (open: boolean) => void; children?: ReactNode }) {
  const id = useId();
  const inside = useRef<HTMLDivElement>(null);
  const was = useRef(open);
  // Only what a press opens grows; what stands open from the beginning, or the keyboard opened, does not.
  useLayoutEffect(() => {
    if (open && !was.current && !inside.current!.previousElementSibling!.matches(':focus-visible')) unfold(inside.current!);
    was.current = open;
  }, [open]);
  return (
    <div className="fold" data-open={open || undefined}>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => onOpen(!open)}>
        <ChevronRight className="small" />
        <bdi>{name}</bdi>
        {sum && <span className="sum">{sum}</span>}
      </button>
      {open && <div ref={inside} id={id}>{children}</div>}
    </div>
  );
}
