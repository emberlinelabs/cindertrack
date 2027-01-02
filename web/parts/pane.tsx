import type { ReactNode } from 'react';
import './pane.css';

interface PaneProps {
  name: ReactNode;
  /** Beside its name, in small. */
  note?: ReactNode;
  /** At the far edge of its head: a number, a choice, a tool. */
  end?: ReactNode;
  foot?: ReactNode;
  /** Its name for a screen reader, where `name` is more than words. */
  label?: string;
  children: ReactNode;
}

/** A card whose head and foot are lines of their own, with a hairline to what lies between: lists, tables and drawings. For a few words there is `Card`. */
export const Pane = ({ name, note, end, foot, label, children }: PaneProps) => (
  <section className="pane" aria-label={label ?? (typeof name === 'string' ? name : undefined)}>
    <header><h3>{name}</h3>{note && <small>{note}</small>}{end && <span>{end}</span>}</header>
    {children}
    {foot && <footer>{foot}</footer>}
  </section>
);
