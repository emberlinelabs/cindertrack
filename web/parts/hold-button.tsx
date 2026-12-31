import { useEffect, useRef, useState } from 'react';
import { tellFailed } from '../list/way-back.ts';
import './hold-button.css';

/** So long it is held: the time of the fill in `hold-button.css`. */
const holds = 900;

/** For what is lost for good: pressed and held until it is full. The keyboard and a screen reader, which cannot hold, do it with one press. `hold`: what stands on it after a press that was too short. */
export function HoldButton({ label, hold, onDone }: { label: string; hold: string; onDone(): void | Promise<void> }) {
  const [is, setIs] = useState<'rest' | 'held' | 'short' | 'busy'>('rest');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const does = () => {
    clearTimeout(timer.current);
    if (is === 'busy') return;
    setIs('busy');
    void Promise.resolve(onDone()).catch(tellFailed).finally(() => setIs('rest'));
  };
  const letGo = () => {
    clearTimeout(timer.current);
    setIs((now) => (now === 'held' ? 'short' : now));
  };
  return (
    <button
      type="button" className="button hold-button" data-kind="main" data-held={is === 'held' || undefined} aria-label={label} aria-description={hold} aria-busy={is === 'busy' || undefined}
      onPointerDown={(event) => { if (event.button !== 0 || is === 'busy') return; setIs('held'); clearTimeout(timer.current); timer.current = setTimeout(does, holds); }}
      onPointerMove={({ currentTarget, clientX, clientY }) => { if (is !== 'held') return; const { left, right, top, bottom } = currentTarget.getBoundingClientRect(); if (clientX < left || clientX > right || clientY < top || clientY > bottom) letGo(); }}
      onPointerUp={letGo} onPointerCancel={letGo} onPointerLeave={letGo} onContextMenu={(event) => event.preventDefault()}
      onClick={({ detail }) => { if (detail === 0) does(); }}
    >
      {/* Both lie in one place, so that it keeps its width. */}
      <span className="of-hold"><span data-off={is === 'short' || undefined}>{label}</span><span aria-hidden="true" data-off={is !== 'short' || undefined}>{hold}</span></span>
    </button>
  );
}
