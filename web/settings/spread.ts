import { flushSync } from 'react-dom';
import './spread.css';

let last = { x: 0, y: 0 };
let newest: ViewTransition | null = null;
if (typeof window !== 'undefined') window.addEventListener('pointerdown', ({ clientX: x, clientY: y }) => { last = { x, y }; }, { capture: true, passive: true });

/** Day or night spreads over the page from where it was pressed. Without a pointer, for less motion and in a browser that cannot, it is there at once. */
export function spread(change: () => void): void {
  const isByKeys = document.activeElement?.matches(':focus-visible') ?? false;
  if (!document.startViewTransition || isByKeys || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  const { x, y } = last;
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  root.dataset.spreads = '';
  const turning = document.startViewTransition(() => flushSync(change));
  newest = turning;
  void turning.ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  // A second press ends the first one early, and still spreads.
  void turning.finished.catch(() => {}).then(() => { if (newest === turning) delete root.dataset.spreads; });
}
