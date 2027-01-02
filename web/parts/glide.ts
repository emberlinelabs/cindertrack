const isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** A time as a style sheet writes it: the build makes `.26s` of `260ms`. */
export const inMs = (time: string): number => Number.parseFloat(time) * (/\ds$/.test(time.trim()) ? 1000 : 1);
/** As drawers slide: the time and the curve stand in `styles/tokens.css`. */
function slides(it: Element): KeyframeAnimationOptions {
  const look = getComputedStyle(it);
  return { duration: inMs(look.getPropertyValue('--slide')) || 260, easing: look.getPropertyValue('--ease-slide').trim() || 'ease-out' };
}

/** Lets a thing glide to its place from where it was seen, `down` pixels under it and `along` beside it. Null: it stands there at once, as it is so near or the reader wants less motion. */
export function glideFrom(it: HTMLElement, down: number, along = 0): Animation | null {
  if (Math.max(Math.abs(down), Math.abs(along)) < 1 || isStill()) return null;
  return it.animate([{ translate: `${along}px ${down}px` }, { translate: '0 0' }], slides(it));
}

/** Lets a sheet that was pulled `down` leave over the lower edge, and stays there. Null: the reader wants less motion. */
export function glideOut(it: HTMLElement, down: number): Animation | null {
  if (isStill()) return null;
  return it.animate([{ translate: `0 ${down}px` }, { translate: '0 100%' }], { ...slides(it), duration: inMs(getComputedStyle(it).getPropertyValue('--quick')) || 120, fill: 'forwards' });
}

/** Lets what has just come into the page grow to its height. */
export function unfold(it: HTMLElement): void {
  if (isStill() || it.offsetHeight === 0 || !it.animate) return;
  it.animate([{ height: 0, opacity: 0, overflow: 'clip' }, { height: `${it.offsetHeight}px`, opacity: 1, overflow: 'clip' }], slides(it));
}
