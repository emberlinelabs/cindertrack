import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import './empty-state.css';

/**
 * Where nothing is yet: what will stand there, in a line, and the first act. `name` is left out where a heading over it has said it. Without an act it is a
 * remark and has no drawing. `look="row"`: in a card with rows, as one of them.
 */
export function EmptyState({ icon: Icon, name, children, act, look }: { icon?: LucideIcon | undefined; name?: ReactNode; children?: ReactNode; act?: ReactNode; look?: 'row' }) {
  return (
    <div className="empty-state" data-look={look}>
      {Icon && <span aria-hidden="true"><Icon /></span>}
      {name && <h3>{name}</h3>}
      {children && <p>{children}</p>}
      {act}
    </div>
  );
}
