import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { tellFailed } from '../list/way-back.ts';
import './hold-button.css';

/** So long it is held: the time of the fill in `hold-button.css`. */
const holds = 900;

/** For what is lost for good: pressed and held until it is full. The keyboard and a screen reader, which cannot hold, do it with one press. `hold`: what stands on it after a press that was too short. */
export function HoldButton({ label, hold, onDone }: { label: string; hold: string; onDone(): void | Promise<void> }) {
  const [is, setIs] = useState<'rest' | 'held' | 'short' | 'busy'>('rest');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The finger or the button that holds it. */
  const holder = useRef<number | null>(null);
  const does = () => {
    clearTimeout(timer.current);
    if (is === 'busy') return;
    setIs('busy');
    void Promise.resolve(onDone()).catch(tellFailed).finally(() => setIs('rest'));
  };
  const letGo = () => {
    clearTimeout(timer.current);
    holder.current = null;
    setIs((now) => (now === 'held' ? 'short' : now));
  };
  // Whoever goes to another window holds it no longer.
  useEffect(() => {
    window.addEventListener('blur', letGo);
    return () => {
      window.removeEventListener('blur', letGo);
      clearTimeout(timer.current);
    };
  }, []);
  /** Whether a pointer was here before the click: one of a screen reader comes without. */
  const wasPressed = useRef(false);
  const by = (does: () => void) => ({ pointerId }: PointerEvent) => { if (pointerId === holder.current) does(); };
  return (
    <button
      type="button" className="button hold-button" data-kind="main" data-held={is === 'held' || undefined} aria-label={label} aria-description={hold} aria-busy={is === 'busy' || undefined}
      onPointerDown={(event) => { if (event.button !== 0 || !event.isPrimary || is === 'busy') return; holder.current = event.pointerId; wasPressed.current = true; setIs('held'); clearTimeout(timer.current); timer.current = setTimeout(does, holds); }}
      onPointerMove={({ currentTarget, clientX, clientY, pointerId }) => { if (is !== 'held' || pointerId !== holder.current) return; const { left, right, top, bottom } = currentTarget.getBoundingClientRect(); if (clientX < left || clientX > right || clientY < top || clientY > bottom) letGo(); }}
      onPointerUp={by(letGo)} onPointerCancel={by(letGo)} onPointerLeave={by(letGo)} onContextMenu={(event) => event.preventDefault()}
      onClick={({ detail }) => { if (detail === 0 || !wasPressed.current) does(); wasPressed.current = false; }}
    >
      {/* Both lie in one place, so that it keeps its width. */}
      <span className="of-hold"><span data-off={is === 'short' || undefined}>{label}</span><span aria-hidden="true" data-off={is !== 'short' || undefined}>{hold}</span></span>
    </button>
  );
}
