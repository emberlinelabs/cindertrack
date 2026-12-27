/** How pictures are looked at: all of them alike. `x` and `y` move the middle, in pixels of the screen. */
export interface Look {
  scale: number;
  x: number;
  y: number;
}
export const wholePicture: Look = { scale: 1, x: 0, y: 0 };
const closest = 8;

interface Size {
  width: number;
  height: number;
}
const within = (value: number, most: number) => Math.min(most, Math.max(-most, value));

/** A picture never leaves its place altogether: half of the view stays full. */
function held({ scale, x, y }: Look, { width, height }: Size): Look {
  if (scale <= 1) return wholePicture;
  return { scale, x: within(x, (width * (scale - 1)) / 2), y: within(y, (height * (scale - 1)) / 2) };
}

/** Nearer by `by`; what lies under `at`, counted from the middle of the view, stays there. */
export function nearer(look: Look, by: number, at: { x: number; y: number }, view: Size): Look {
  const scale = Math.min(closest, Math.max(1, look.scale * by));
  const grown = scale / look.scale;
  return held({ scale, x: at.x - (at.x - look.x) * grown, y: at.y - (at.y - look.y) * grown }, view);
}
export const moved = (look: Look, x: number, y: number, view: Size): Look => held({ ...look, x: look.x + x, y: look.y + y }, view);

const leastBeside = 600;
/** Side by side only when each gets room enough to be looked at. */
export const areBeside = (count: number, width: number, gap: number): boolean => count > 1 && (width - gap * (count - 1)) / count >= leastBeside;
