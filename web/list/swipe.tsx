import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import './swipe.css';

export interface SwipeAct { label: string; icon: LucideIcon; does(): unknown }

/** So near to the edge of the screen a finger means the browser's own way back. */
const edge = 24;
/** So much of the line uncovered does the last act by itself; and always so much more than its buttons take, whose names are long in some languages. */
const most = 0.6;
const beyond = 40;
/** So far a finger goes before it is known whether it scrolls or swipes. */
const undecided = 10;
/** Pixels in a millisecond: faster than this is a flick, which says by itself where the line shall go. */
const flick = 0.4;
/** So long after the last move a finger has come to rest, and flicks no more. */
const rested = 50;

/** The line of a chat under a finger: drawn aside it uncovers what is done most. All of that stands in its menu too. Drawn most of the way the last of `acts` is done at once. */
export function Swipe({ acts, children }: { acts: SwipeAct[]; children: ReactNode }): ReactNode {
  const row = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [isShown, setShown] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const [isFar, setFar] = useState(false);
  const hand = useRef<{ id: number; x: number; y: number; from: number; at: number; speed: number; when: number; isSwipe: boolean } | null>(null);
  const isNoPress = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** To the end of the line, whichever way the words run. */
  const way = () => (getComputedStyle(row.current!).direction === 'rtl' ? 1 : -1);
  const put = (at: number) => { face.current!.style.translate = at === 0 ? '' : `${way() * at}px`; };
  const settle = (at: number) => {
    delete row.current!.dataset.held;
    put(at);
    setOpen(at > 0);
    setFar(false);
    clearTimeout(timer.current);
    // Longer than the way back takes.
    if (at === 0) timer.current = setTimeout(() => setShown(false), 400);
  };
  const isMost = (at: number) => at > Math.max(row.current!.offsetWidth * most, rail.current!.offsetWidth + beyond);
  const last = acts.at(-1)!;
  const doLast = async () => {
    settle(row.current!.offsetWidth);
    try {
      await last.does();
    } finally {
      // Where it asks first, or could not be done, the line is still there.
      if (row.current) settle(0);
    }
  };
  useEffect(() => {
    if (!isOpen) return;
    const away = ({ target }: Event) => { if (!row.current?.contains(target as Node)) settle(0); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [isOpen]);

  function down(event: PointerEvent): void {
    const target = event.target as Element;
    // A second finger changes nothing of what the first one does.
    if (!event.isPrimary) return;
    isNoPress.current = false;
    if (event.pointerType === 'mouse' || !row.current!.contains(target) || target.closest('.over, dialog, input, .swipe-acts')) return;
    // A press on a line that is drawn aside only brings it back.
    isNoPress.current = isOpen;
    if (event.clientX < edge || event.clientX > innerWidth - edge) return;
    const now = Math.abs(Number.parseFloat(getComputedStyle(face.current!).translate)) || 0;
    hand.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: now, at: now, speed: 0, when: event.timeStamp, isSwipe: false };
  }
  function moved(event: PointerEvent): void {
    const its = hand.current;
    if (!its || event.pointerId !== its.id) return;
    const [x, y] = [event.clientX - its.x, event.clientY - its.y];
    if (!its.isSwipe) {
      if (Math.max(Math.abs(x), Math.abs(y)) < undecided) return;
      if (Math.abs(y) >= Math.abs(x) || (its.from === 0 && x * way() < 0)) { hand.current = null; return; }
      its.isSwipe = isNoPress.current = true;
      // It goes on from here, without a jump over what was needed to know it.
      its.x = event.clientX;
      clearTimeout(timer.current);
      row.current!.dataset.held = '';
      flushSync(() => setShown(true));
      return;
    }
    const at = Math.max(0, its.from + x * way());
    if (event.timeStamp > its.when) its.speed = (at - its.at) / (event.timeStamp - its.when);
    Object.assign(its, { at, when: event.timeStamp });
    put(at);
    setFar(at > its.from && isMost(at));
  }
  function up(event: PointerEvent, isOver = false): void {
    const its = hand.current;
    if (isOver ? !its : event.pointerId !== its?.id) { if (isOpen && isNoPress.current) settle(0); return; }
    hand.current = null;
    if (!its!.isSwipe) { if (isOpen) settle(0); return; }
    const wide = rail.current!.offsetWidth;
    if (isOver) return settle(its!.from > 0 ? wide : 0);
    const speed = event.timeStamp - its!.when > rested ? 0 : its!.speed;
    if (its!.at > its!.from && isMost(its!.at) && speed > -flick) return void doLast();
    settle(speed > flick || (its!.at > wide / 2 && speed > -flick) ? wide : 0);
  }

  return (
    <div
      ref={row} className="swipe" data-shown={isShown || undefined} onPointerDown={down} onPointerMove={moved} onPointerUp={(event) => up(event)} onPointerCancel={(event) => up(event, true)}
      onClickCapture={(event) => {
        // One without a finger, as from a screen reader, is always meant.
        if (event.detail === 0 || !isNoPress.current || !face.current!.contains(event.target as Node)) return;
        isNoPress.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {isShown && (
        <div className="swipe-acts" data-far={isFar || undefined} inert={!isOpen}>
          <div ref={rail}>
            {acts.map((one) => <button key={one.label} type="button" onClick={() => { if (one === last) return void doLast(); settle(0); void one.does(); }}><one.icon /><span>{one.label}</span></button>)}
          </div>
        </div>
      )}
      <div ref={face} className="swipe-face">{children}</div>
    </div>
  );
}
