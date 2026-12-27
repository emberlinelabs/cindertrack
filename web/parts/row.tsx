import type { ReactNode } from 'react';
import './row.css';

interface RowProps {
  /** A mark or a logo; it stands in a column of its own. */
  lead?: ReactNode;
  name: ReactNode;
  under?: ReactNode;
  /** A time, a count, a button. What can be pressed in it stays a thing of its own. */
  end?: ReactNode;
  href?: string;
  onPress?: () => void;
  /** This one is open. */
  on?: boolean;
}

/** A line of any list. The whole of it opens what it names. */
export function Row({ lead, name, under, end, href, onPress, on = false }: RowProps) {
  const words = <bdi>{name}</bdi>;
  return (
    <div className="row" data-on={on || undefined}>
      {lead && <span className="lead">{lead}</span>}
      {href !== undefined ? (
        <a className="name" href={href} aria-current={on ? 'page' : undefined} onClick={onPress}>{words}</a>
      ) : onPress ? (
        <button className="name" type="button" aria-current={on || undefined} onClick={onPress}>{words}</button>
      ) : (
        <span className="name">{words}</span>
      )}
      {end && <span className="end">{end}</span>}
      {under && <span className="under">{under}</span>}
    </div>
  );
}
