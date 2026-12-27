// What fingers mean on a terminal. The program in it knows only a mouse, and xterm.js leaves touches alone.

export interface TouchActs {
  /** The height of a line now, in pixels. */
  line(): number;
  /** So many lines; below zero goes back up. */
  scroll(lines: number): void;
  /** True: it was a link or the like, so no keyboard comes up. */
  tap(x: number, y: number): boolean;
  /** A finger that stayed: selects, and goes on selecting while it moves. */
  hold(x: number, y: number): void;
  extend(x: number, y: number): void;
  /** Two fingers: how much further apart than when they came. The first word is 1. */
  pinch(factor: number): void;
}

/** As long as an iPhone itself takes for a long press. Android has a time of its own, which a person can change, and tells it by `contextmenu`. */
const holdFor = 500;
/** What is left of the speed after a millisecond: as lists of an iPhone run out (`UIScrollView.DecelerationRate.normal`). */
const slowing = 0.998;
/** All the way, in pixels, that a speed of one pixel a millisecond still goes. */
const stillGoes = -1 / Math.log(slowing);
/** A frame in milliseconds, at the 60 a second every phone draws. */
const frame = 1000 / 60;
/** The speed of a finger that leaves is that of its last four frames: of two it is chance, and more still know how it began. */
const lately = 4 * frame;

type Is = 'nothing' | 'pressed' | 'scrolls' | 'selects' | 'pinches' | 'stopped';

/** Gives back what ends it. The place needs `touch-action: none`. */
export function hearTouch(place: HTMLElement, acts: TouchActs): () => void {
  const over = new AbortController();
  const fingers = new Map<number, { x: number; y: number }>();
  let is: Is = 'nothing';
  let from = { x: 0, y: 0 };
  let apart = 1;
  let rest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let coasting = 0;
  /** Where the finger was lately, for its speed when it leaves. */
  let way: { y: number; at: number }[] = [];
  let usedUp = false;

  function move(pixels: number): void {
    const line = acts.line();
    rest += pixels;
    const lines = Math.trunc(rest / line);
    rest -= lines * line;
    if (lines !== 0) acts.scroll(-lines);
  }

  function coast(speed: number): void {
    // Two frames always have half a window in common, so that one can follow; a thumb is not that fast, a page that hung for a moment thinks so.
    const fastest = place.clientHeight / 2 / frame;
    speed = Math.max(-fastest, Math.min(fastest, speed));
    let last = performance.now();
    const step = (now: number) => {
      const time = Math.min(now - last, 50);
      last = now;
      move(speed * time);
      speed *= slowing ** time;
      // Over when all that is left makes no line any more.
      coasting = Math.abs(speed) * stillGoes > acts.line() ? requestAnimationFrame(step) : 0;
    };
    coasting = requestAnimationFrame(step);
  }

  function select(): void {
    clearTimeout(timer);
    is = 'selects';
    acts.hold(from.x, from.y);
  }

  const distance = () => {
    const [a, b] = [...fingers.values()];
    return Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
  };

  function on<K extends keyof HTMLElementEventMap>(name: K, hear: (event: HTMLElementEventMap[K]) => void): void {
    place.addEventListener(name, hear, { capture: true, passive: false, signal: over.signal });
  }
  on('pointerdown', (event) => {
    if (event.pointerType !== 'touch') return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    clearTimeout(timer);
    if (fingers.size > 1) {
      if (is === 'selects' || fingers.size > 2) return;
      is = 'pinches';
      apart = distance();
      acts.pinch(1);
      return;
    }
    usedUp = false;
    is = coasting ? 'stopped' : 'pressed';
    cancelAnimationFrame(coasting);
    coasting = 0;
    rest = 0;
    from = { x: event.clientX, y: event.clientY };
    way = [{ y: event.clientY, at: performance.now() }];
    if (is === 'pressed') timer = setTimeout(select, holdFor);
  });
  on('pointermove', (event) => {
    const finger = fingers.get(event.pointerId);
    if (!finger) return;
    const { clientX: x, clientY: y } = event;
    let moved = y - finger.y;
    fingers.set(event.pointerId, { x, y });
    if (is === 'pinches') return void (fingers.size === 2 && acts.pinch(distance() / apart));
    if (is === 'selects') return acts.extend(x, y);
    if (is !== 'scrolls') {
      // Under a line there is nothing to scroll yet, so the finger may stray that far. Then all of its way counts, and the text stays under it.
      if (Math.hypot(x - from.x, y - from.y) < acts.line()) return;
      clearTimeout(timer);
      is = 'scrolls';
      moved = y - from.y;
    }
    move(moved);
    const now = performance.now();
    way = [...way.filter(({ at }) => now - at < lately), { y, at: now }];
  });
  function leave(event: PointerEvent, isDone: boolean): void {
    if (!fingers.delete(event.pointerId)) return;
    clearTimeout(timer);
    // The other one of two fingers does not begin to scroll.
    if (fingers.size > 0) return void (is = is === 'selects' ? is : 'stopped');
    const was = is;
    is = 'nothing';
    usedUp = was !== 'pressed' || (isDone && acts.tap(event.clientX, event.clientY));
    const now = performance.now();
    const first = way.find(({ at }) => now - at < lately);
    if (was === 'scrolls' && isDone && first && first.at < now) coast((event.clientY - first.y) / (now - first.at));
  }
  on('pointerup', (event) => leave(event, true));
  on('pointercancel', (event) => leave(event, false));
  // The browser would make up a click afterwards, and with it the keyboard comes up.
  on('touchend', (event) => {
    if (usedUp) event.preventDefault();
  });
  on('contextmenu', (event) => {
    if (is === 'selects' || is === 'pressed') event.preventDefault();
    if (is === 'pressed') select();
  });

  return () => {
    over.abort();
    clearTimeout(timer);
    cancelAnimationFrame(coasting);
  };
}
