import type { ReactNode } from 'react';
import { Mark } from './mark.tsx';
import './thinking-loader.css';

/** What an agent is at, as it goes from one thing to the next: the sign stays, and the new words come in once. `end`: since when. `isOver`: it is through, and `phase` says so. */
export const ThinkingLoader = ({ phase, end, isOver = false }: { phase: string; end?: ReactNode; isOver?: boolean }) => (
  <span className="at-work" role="status"><Mark state={isOver ? 'done' : 'working'} /><span key={phase} className="phase">{phase}</span>{end}</span>
);
