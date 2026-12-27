/** One thing on the page with its height, from the top. */
export interface Row {
  id: string;
  height: number;
}

/** A scroller as the browser tells it: `scrollTop`, `scrollHeight`, `clientHeight`. */
export interface Place {
  top: number;
  height: number;
  view: number;
}

const endOf = ({ height, view }: Place) => Math.max(0, height - view);

/**
 * Whether the reader follows the end, after the scroller has moved from `before` to `now`. Only a hand can change it: up, even a little, leaves
 * the end; down to `near` it comes back. Growing text, a smaller view and the bounce at the end change nothing. Sending a message follows too:
 * that is for the caller to say.
 */
export function followsAfter(follows: boolean, before: Place, now: Place, near = 80): boolean {
  // Where the browser would put it by itself when there is less to scroll.
  const held = Math.min(before.top, endOf(now));
  if (now.top < before.top) return follows && now.top >= held - 1;
  const [was, is] = [endOf(before) - before.top, endOf(now) - now.top];
  return follows || (now.top > before.top && is < was && is <= near);
}

/** Nothing of what was read, or of what stood above it, is there any more: a list so much longer that only its newest part came. */
export function isLost({ before, after, top, view }: { before: Row[]; after: Row[]; top: number; view: number }): boolean {
  const there = new Set(after.map(({ id }) => id));
  let at = 0;
  for (const { id, height } of before) {
    if (at >= top + view) break;
    if (there.has(id)) return false;
    at += height;
  }
  return before.length > 0;
}

/**
 * The new `scrollTop` when the rows change from `before` to `after`. Take `follows` from before the change: what a touch screen says about
 * scrolling comes late. `holds` is a row the person pressed, such as the line of a fold: it stays where it is, and they follow no more.
 */
export function placeAfter(change: { before: Row[]; after: Row[]; top: number; view: number; follows: boolean; holds?: string }): number {
  const { before, after, top, view, follows, holds } = change;
  const now = new Map<string, { top: number; height: number }>();
  let height = 0;
  for (const row of after) {
    now.set(row.id, { top: height, height: row.height });
    height += row.height;
  }
  const end = Math.max(0, height - view);
  const within = (place: number) => Math.min(end, Math.max(0, place));
  if (follows && holds === undefined) return end;

  let at = 0;
  /** The end of the last row above the view that is still there. */
  let above: number | null = null;
  let seen: number | null = null;
  for (const row of before) {
    const there = now.get(row.id);
    const inRow = top - at;
    if (there && row.id === holds) return within(there.top + inRow);
    if (there && seen === null) {
      // A row that starts above the view and got too short to have this place says nothing about it.
      if (at + row.height > top && at < top + view && inRow <= there.height) seen = there.top + inRow;
      else if (at <= top) above = there.top + there.height;
    }
    at += row.height;
  }
  return within(seen ?? above ?? top);
}
