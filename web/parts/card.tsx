import type { ReactNode, Ref } from 'react';
import './card.css';

interface CardProps {
  name: ReactNode;
  note?: ReactNode;
  /** At the end of its name: a tool, a number, or the way to put it away. */
  aside?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
  /** What it is, for whoever goes from one to the next. */
  label?: string;
  /** It lies over the page and not on it, and its name is told to whoever listens when it changes. */
  isOver?: boolean;
  /** With one it can be given the focus. */
  ref?: Ref<HTMLElement>;
}

/** A thing of its own on a sheet: its name with a line under it, what it is about, and at the foot what one does with it. No card lies in a card. */
export function Card({ name, note, aside, foot, children, label, isOver, ref }: CardProps) {
  return (
    <section className="card" ref={ref} tabIndex={ref ? -1 : undefined} aria-label={label} data-over={isOver || undefined}>
      <header><div role={isOver ? 'status' : undefined}><b>{name}</b>{note && <p>{note}</p>}</div>{aside}</header>
      {children}
      {foot && <footer>{foot}</footer>}
    </section>
  );
}
