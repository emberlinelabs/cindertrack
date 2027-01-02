import type { ReactNode } from 'react';
import { Mark, type MarkState } from './mark.tsx';
import './badge.css';

/** A word or two about the thing beside it, on a ground of its own. With a `state` it has its sign too: no state is told by colour alone. */
export const Badge = ({ state, children }: { state?: MarkState; children: ReactNode }) => <span className="badge" data-state={state}>{state && <Mark state={state} />}{children}</span>;
