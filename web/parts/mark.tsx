import { Fragment, useRef, type ReactNode } from 'react';
import './mark.css';

export type MarkState = 'working' | 'ready' | 'done' | 'unchecked' | 'failed' | 'queued' | 'asks' | 'passed';

const ring = <circle cx="8" cy="8" r="5.4" />;
const tick = <path d="m3.9 8.4 2.7 2.7 5.5-5.9" />;
const shapes: Record<MarkState, ReactNode> = {
  asks: <><circle data-solid cx="8" cy="8" r="6" /><path data-hole d="M6.3 6.6c0-1 .75-1.65 1.75-1.65s1.7.65 1.7 1.5c0 1.2-1.7 1.25-1.7 2.35M8.05 10.9h.01" /></>,
  ready: <>{ring}<path d="m5.7 8.2 1.6 1.6 3.1-3.4" /></>,
  // The logo at work: its track, and the ember in the gap.
  working: <><path d="M12.3 3.7H7.7a4.3 4.3 0 0 0 0 8.6" /><path data-ember d="M10.4 12.3h2.5" /></>,
  done: tick,
  passed: tick,
  unchecked: <circle cx="8" cy="8" r="5.3" strokeDasharray="2.08 2.08" />,
  failed: <>{ring}<path d="m6.2 6.2 3.6 3.6M9.8 6.2 6.2 9.8" /></>,
  queued: ring,
};

/** The state of a thing, by shape. Without `label` its word stands beside it. */
export function Mark({ state, label }: { state: MarkState; label?: string }) {
  const first = useRef(state);
  return (
    // One that was seen at something else draws its sign; one that is only shown has it.
    <svg className="mark" data-state={state} data-turned={first.current !== state || undefined} viewBox="0 0 16 16" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {/* Drawn anew for each state, or the browser would only bend the old line. */}
      <Fragment key={state}>{shapes[state]}</Fragment>
    </svg>
  );
}
