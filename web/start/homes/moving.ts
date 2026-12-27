import { onWorn } from '../../frame/look.ts';

interface Moving {
  /** The page it lies under: its pointer, its box and its greeting are what the drawing answers to. */
  home: HTMLElement;
  /** What is drawn on: it stands while that is out of sight. */
  seen: HTMLElement;
  /** So many milliseconds at least from one picture to the next. */
  gapAt(now: number): number;
  /** `isOnce`: one picture while nothing moves. */
  draw(now: number, isOnce: boolean): void;
  /** Day or night, another palette, another size. */
  changed(): void;
  /** Something has still to come to its end although the page rests. */
  hasMore?(): boolean;
}

/** When a drawing moves, when it stands, and when it is drawn anew although it stands. Whoever wants less motion gets the picture, and a page that sleeps costs nothing. */
export function openMoving({ home, seen, gapAt, draw, changed, hasMore = () => false }: Moving) {
  const less = matchMedia('(prefers-reduced-motion: reduce)');
  const over = new AbortController();
  const { signal } = over;
  let frame = 0;
  let last = performance.now();
  let isInView = true;
  let isLost = false;
  const mayMove = () => !isLost && isInView && !home.hasAttribute('data-asleep') && document.visibilityState === 'visible' && !less.matches;
  function step(now: number): void {
    frame = 0;
    if (now - last >= gapAt(now)) {
      last = now;
      draw(now, false);
    }
    if (mayMove() || (!isLost && hasMore())) frame = requestAnimationFrame(step);
  }
  function resume(): void {
    if (frame || !mayMove()) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }
  function drawOnce(): void {
    if (!frame && !isLost) draw(performance.now(), true);
  }
  document.addEventListener('visibilitychange', resume, { signal });
  less.addEventListener('change', () => { resume(); drawOnce(); }, { signal });
  const offWorn = onWorn(changed);
  const states = new MutationObserver((all) => {
    if (all.some(({ attributeName }) => attributeName === 'data-night')) changed();
    resume();
  });
  states.observe(home, { attributes: true, attributeFilter: ['data-asleep', 'data-night'] });
  const view = new IntersectionObserver(([entry]) => {
    isInView = entry?.isIntersecting ?? true;
    resume();
  });
  view.observe(seen);
  return {
    drawOnce,
    resume,
    mayMove,
    isLess: () => less.matches,
    /** The browser took the graphics away, as iOS does behind another app: the plain picture under it stays for good. */
    lose(): void {
      isLost = true;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    end(): void {
      isLost = true;
      cancelAnimationFrame(frame);
      over.abort();
      offWorn();
      states.disconnect();
      view.disconnect();
    },
  };
}

/** Both fires, red, green and blue from 0 to 1: the ember of the logo, and what glows around it. */
export function firesOn(home: HTMLElement): { hot: Rgb; glow: Rgb } {
  const probe = home.appendChild(Object.assign(document.createElement('i'), { hidden: true }));
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
  // What a token says by day and by night is only told by something that wears it.
  const read = (name: string): Rgb => {
    probe.style.color = `var(${name})`;
    pen.fillStyle = getComputedStyle(probe).color;
    pen.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = pen.getImageData(0, 0, 1, 1).data;
    return [red / 255, green / 255, blue / 255];
  };
  const fires = { hot: read('--ember-hot'), glow: read('--ember-glow') };
  probe.remove();
  return fires;
}
export type Rgb = [red: number, green: number, blue: number];

/** What the box asks of a drawing: nothing, that somebody is in it, or that words stand in it. */
export function writingIn(home: HTMLElement): number {
  const field = home.querySelector<HTMLTextAreaElement>('.composer textarea');
  return field?.value.trim() ? 1 : field && document.activeElement === field && !field.hasAttribute('data-by-itself') ? 0.45 : 0;
}
