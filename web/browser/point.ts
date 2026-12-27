/** Between the picture of a page on the screen and the page itself. All of it is reckoning: nothing here knows a DOM. */

export interface Point {
  x: number;
  y: number;
}
export interface Extent {
  width: number;
  height: number;
}
/** How the picture lies in its box. */
export interface View {
  box: Extent;
  /** The page, in its own points, as each picture tells it. */
  page: Extent;
  /** 1: the whole page just fits into the box. */
  zoom: number;
  /** Where the picture's corner stands in the box. */
  corner: Point;
}
export interface Finger extends Point {
  id: number;
}
/** What goes to the page, as the core understands it. Places are the page's. */
export type Done = ({ type: 'press'; down: boolean } & Point) | ({ type: 'wheel'; dx: number; dy: number } & Point);

const mostZoom = 5;
/** A finger that moved less than this stood still. */
const still = 10;

/** Points of the screen for each point of the page. */
export const scaleOf = ({ box, page, zoom }: Pick<View, 'box' | 'page' | 'zoom'>): number => Math.min(box.width / page.width, box.height / page.height) * zoom;

/** The same view within its bounds: what is smaller than the box stands in the middle, what is larger leaves no gap. */
function settled(view: View): View {
  const scale = scaleOf(view);
  const along = (corner: number, box: number, page: number) => {
    const room = box - page * scale;
    return room >= 0 ? room / 2 : Math.min(0, Math.max(room, corner));
  };
  const { box, page, corner } = view;
  return { ...view, corner: { x: along(corner.x, box.width, page.width), y: along(corner.y, box.height, page.height) } };
}

/** The whole page. To be asked again when the box or the page has another size. */
export const fitted = (box: Extent, page: Extent): View => settled({ box, page, zoom: 1, corner: { x: 0, y: 0 } });

/** The place on the page under a point of the box; null beside the picture. */
export function toPage(view: View, { x, y }: Point): Point | null {
  const scale = scaleOf(view);
  const place = { x: (x - view.corner.x) / scale, y: (y - view.corner.y) / scale };
  return place.x >= 0 && place.y >= 0 && place.x < view.page.width && place.y < view.page.height ? place : null;
}

/** Where a place of the page stands in the box, also when it is out of sight. */
export function toScreen(view: View, { x, y, width, height }: Point & Extent): Point & Extent {
  const scale = scaleOf(view);
  return { x: view.corner.x + x * scale, y: view.corner.y + y * scale, width: width * scale, height: height * scale };
}

export const moved = (view: View, dx: number, dy: number): View => settled({ ...view, corner: { x: view.corner.x + dx, y: view.corner.y + dy } });

/** Nearer or farther, so that what stands at `around` stays there. */
export function zoomed(view: View, by: number, around: Point): View {
  const zoom = Math.min(mostZoom, Math.max(1, view.zoom * by));
  const grown = zoom / view.zoom;
  const corner = { x: around.x - (around.x - view.corner.x) * grown, y: around.y - (around.y - view.corner.y) * grown };
  return settled({ ...view, zoom, corner });
}

/** What the fingers have done so far. `over`: whatever else happens until all are lifted means nothing. */
export type Touching = { kind: 'none' | 'over' } | { kind: 'one'; from: Point; last: Point; moves: boolean } | { kind: 'two'; fingers: [Finger, Finger] };
export const untouched: Touching = { kind: 'none' };

const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const apart = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

/**
 * One finger that stands still presses, one that moves scrolls the page, two move the picture and bring it nearer. `fingers` are all that
 * touch the box after this event; `canceled`: the system took them away, so nothing was meant.
 */
export function touch(was: Touching, view: View, fingers: Finger[], canceled = false): { now: Touching; view: View; done: Done[] } {
  const stay = (now: Touching, done: Done[] = []) => ({ now, view, done });
  if (canceled) return stay(fingers.length > 0 ? { kind: 'over' } : untouched);
  const [first, second] = fingers;
  if (!first) {
    const place = was.kind === 'one' && !was.moves && toPage(view, was.from);
    return stay(untouched, place ? [true, false].map((down) => ({ type: 'press', down, ...place })) : []);
  }
  if (second) {
    if (was.kind === 'over' || fingers.length > 2) return stay({ kind: 'over' });
    const now: Touching = { kind: 'two', fingers: [first, second] };
    // Another finger than before: they only take hold.
    if (was.kind !== 'two' || was.fingers.some(({ id }, index) => id !== fingers[index]!.id)) return stay(now);
    const [before, after] = [between(...was.fingers), between(first, second)];
    const nearer = zoomed(moved(view, after.x - before.x, after.y - before.y), apart(first, second) / apart(...was.fingers), after);
    return { now, view: nearer, done: [] };
  }
  if (was.kind === 'none') return stay({ kind: 'one', from: first, last: first, moves: false });
  // One of two was lifted: the other one did not mean the page.
  if (was.kind !== 'one') return stay({ kind: 'over' });
  const moves = was.moves || Math.hypot(first.x - was.from.x, first.y - was.from.y) > still;
  if (!moves) return stay(was);
  const place = toPage(view, was.from);
  const scale = scaleOf(view);
  const wheel: Done[] = place ? [{ type: 'wheel', ...place, dx: (was.last.x - first.x) / scale, dy: (was.last.y - first.y) / scale }] : [];
  return stay({ ...was, last: first, moves }, wheel);
}
