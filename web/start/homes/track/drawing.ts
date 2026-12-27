import type { Living } from '../living.ts';

/** Lying on the ground at the foot of the page (Cinder Track), or seen from above around the message box (Ember Bend). */
export type CinderTrackView = 'ground' | 'bend';

/** What the track is laid out around, in CSS pixels from the page's top left corner. */
type HomePlace = {
  width: number;
  height: number;
  /** The lines over the message box, top to bottom: the name of the project and, on a phone, who works. */
  greeting: ReadonlyArray<{ left: number; top: number; bottom: number }>;
  boxTop: number;
  /** The greeting and the message box stand together in the middle (a wide screen), not the box at the bottom (a phone). */
  isCentred: boolean;
};

type Point = { x: number; y: number; scale: number };

export type CinderTrackLayout = {
  bounds: { left: number; top: number; width: number; height: number };
  /** `along` 0-1 from the far arm's open end round the bend to the near arm's; `across` -1 (inner edge) to 1. */
  pointAt: (along: number, across: number) => Point;
  /** The track's length and half its width, in the units `scale` turns into pixels. */
  length: number;
  halfWidth: number;
  lump: number;
  /** How much lower than wide a lump looks. */
  squash: number;
  /** Seen from above both ends of the track are in view and round. */
  hasRoundEnds: boolean;
};

/** One chat at work on the track. `along` moves on while it works and stands while it waits for the user. */
export type TrackRunner = { lane: number; along: number; power: number; isWaiting: boolean; isLeaving: boolean };

const LANES = 3;
const MAX_RUNNERS = 9;
// The middle lane fills first. Where the first runner of a lane comes in: in view on both pages, and not all in one place.
const LANES_IN_TURN = [1, 0, 2];
const LANE_STARTS = [0.4, 0.62, 0.86];
/** Where the one ember sets out from while nobody runs: on the last stretch, as in the logo. */
export const REST_ALONG = 0.88;

// The message box as a new chat opens it, and the row of buttons under it. Fixed, so a prompt that grows does not
// push the track down.
const BOX_AND_DOCK_HEIGHT = 200;
const CARD_WIDTH = 768;
// Room for the light around the track.
const GLOW_MARGIN = 110;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Two arms and the half circle between them, `v` counted outwards from the middle line. */
function trackShape(far: number, near: number, bend: number, start: number, end: number) {
  const radius = Math.abs(near - far) / 2;
  const middle = (near + far) / 2;
  const outwards = near > far ? 1 : -1;
  const farArm = start - bend;
  const halfCircle = Math.PI * radius;
  return {
    length: farArm + halfCircle + end - bend,
    at: (s: number, v: number): [number, number] => {
      if (s < farArm) return [start - s, far - outwards * v];
      if (s > farArm + halfCircle) return [bend + s - farArm - halfCircle, near + outwards * v];
      const angle = (s - farArm) / radius;
      return [bend - Math.sin(angle) * (radius + v), middle - outwards * Math.cos(angle) * (radius + v)];
    },
  };
}

// The ground is a plane under a camera: `z` is how far away, and the picture shrinks with 1/z.
const NEAR_Z = 1.3;
const FAR_Z = 2.5;

function layOutOnGround(place: HomePlace): CinderTrackLayout | null {
  const { width, height, isCentred, boxTop } = place;
  const greetingBottom = place.greeting.at(-1)!.bottom;
  const foot = isCentred ? height : boxTop + 10;
  const room = Math.min(foot - (isCentred ? boxTop + BOX_AND_DOCK_HEIGHT : greetingBottom + 8), isCentred ? 340 : 190);
  if (room < 90) return null;

  const farY = foot - room * 0.825;
  const nearY = foot - room * 0.317;
  const focal = (nearY - farY) / (1 / NEAR_Z - 1 / FAR_Z);
  const horizonY = farY - focal / FAR_Z;
  const toScreen = (x: number, z: number): Point => ({ x: width / 2 + (x * focal) / z, y: horizonY + focal / z, scale: focal / z });
  const halfWidth = 0.225;
  const edge = clamp(width * 0.05, 8, 90);
  const reach = (z: number) => ((width / 2) * z) / focal;
  const radius = (FAR_Z - NEAR_Z) / 2;
  // As far left as the whole bend stays in view: what is nearer reaches further out, so the lowest part is not the first.
  let bend = -Infinity;
  for (let angle = 0; angle <= Math.PI; angle += Math.PI / 32) {
    const z = (NEAR_Z + FAR_Z) / 2 - Math.cos(angle) * (radius + halfWidth);
    bend = Math.max(bend, ((edge - width / 2) * z) / focal + Math.sin(angle) * (radius + halfWidth));
  }
  const shape = trackShape(FAR_Z, NEAR_Z, bend, reach(FAR_Z) * 1.12, reach(NEAR_Z) * 1.2);
  const top = Math.max(0, Math.floor(farY - GLOW_MARGIN));
  return {
    bounds: { left: 0, top, width, height: Math.ceil(foot) - top },
    pointAt: (along, across) => toScreen(...shape.at(along * shape.length, across * halfWidth)),
    length: shape.length,
    halfWidth,
    // On a small track the coals stay large enough to be seen as coals.
    lump: Math.max(0.043, 9 / (focal / NEAR_Z)),
    squash: 0.74,
    hasRoundEnds: false,
  };
}

function layOutAround(place: HomePlace): CinderTrackLayout | null {
  const { width, height, isCentred, boxTop, greeting } = place;
  const greetingTop = greeting[0]!.top;
  const greetingBottom = greeting.at(-1)!.bottom;
  const cardLeft = Math.max(0, (width - CARD_WIDTH) / 2);
  const roomAbove = greetingTop;
  const lowerEdge = isCentred ? boxTop + BOX_AND_DOCK_HEIGHT : greetingBottom;
  const roomBelow = (isCentred ? height : boxTop) - lowerEdge;
  const halfWidth = Math.floor(Math.min(isCentred ? 27 : 16, roomAbove / 2 - 8, roomBelow / 2 - 8));
  if (halfWidth < 9) return null;

  const farY = greetingTop - Math.min(roomAbove / 2, isCentred ? 115 : 84);
  const nearY = lowerEdge + Math.min(roomBelow / 2, 95);
  const radius = (nearY - farY) / 2;
  // Never behind the greeting: in a narrow column the bend rather leaves it on the left.
  const middleY = (farY + nearY) / 2;
  const innerRadius = radius - halfWidth;
  const clearOf = greeting.flatMap(({ left: edge, top: upper, bottom: lower }) =>
    [upper, lower].map((y) => edge - 12 - radius - halfWidth + Math.sqrt(Math.max(0, innerRadius ** 2 - (y - middleY) ** 2))));
  const left = Math.min(Math.max(isCentred ? 12 : 5, cardLeft - 144), ...clearOf);
  const bend = left + halfWidth + radius;
  // Both ends stand a little past the message box, or run out of a column that has no room for them.
  const cardRight = width - cardLeft;
  const endsInView = cardRight + 60 + halfWidth < width;
  const start = endsInView ? cardRight + 23 : width + 30;
  const end = endsInView ? cardRight + 56 : width + 60;
  const shape = trackShape(farY, nearY, Math.min(bend, start), start, end);
  const top = Math.max(0, Math.floor(farY - halfWidth - GLOW_MARGIN));
  const boundsLeft = Math.max(0, Math.floor(left - GLOW_MARGIN));
  return {
    bounds: {
      left: boundsLeft,
      top,
      width: Math.ceil(Math.min(width, end + GLOW_MARGIN)) - boundsLeft,
      height: Math.ceil(Math.min(height, nearY + halfWidth + GLOW_MARGIN)) - top,
    },
    pointAt: (along, across) => {
      const [x, y] = shape.at(along * shape.length, across * halfWidth);
      return { x, y, scale: 1 };
    },
    length: shape.length,
    halfWidth,
    lump: isCentred ? 9 : 7,
    squash: 0.95,
    hasRoundEnds: true,
  };
}

/** Where the track runs on this page; null where the greeting and the message box leave no room for it. */
export function layOutCinderTrack(view: CinderTrackView, place: HomePlace): CinderTrackLayout | null {
  return view === 'ground' ? layOutOnGround(place) : layOutAround(place);
}

/**
 * Brings the runners in line with the chats at work: a new one comes in on the emptiest lane, one that is over burns
 * out where it is, and the others keep their lane and place.
 */
export function syncTrackRunners(runners: Map<string, TrackRunner>, living: readonly Living[]): void {
  // Whoever is on the track stays there: with more than it holds, a question or a new turn changes who is the longest at work.
  const live = living.toSorted((a, b) => Number(runners.has(b.id)) - Number(runners.has(a.id))).slice(0, MAX_RUNNERS);
  const liveIds = new Set(live.map(({ id }) => id));
  for (const [id, runner] of runners) runner.isLeaving = !liveIds.has(id);
  for (const { id, asks } of live) {
    const known = runners.get(id);
    if (known) {
      known.isWaiting = asks;
      continue;
    }
    const matesIn = (lane: number) => [...runners.values()].filter((runner) => runner.lane === lane);
    const lane = LANES_IN_TURN.reduce((best, next) => (matesIn(next).length < matesIn(best).length ? next : best));
    // Two in one place would be seen as one, and stay so: they all run at the same speed.
    const roomAt = (place: number) => Math.min(1, ...matesIn(lane).map((mate) => Math.min(Math.abs(mate.along - place), 1 - Math.abs(mate.along - place))));
    const along = [0, 0.31, 0.62].map((further) => (LANE_STARTS[lane]! + further) % 1).reduce((best, next) => (roomAt(next) > roomAt(best) ? next : best));
    runners.set(id, { lane, along, power: 0, isWaiting: asks, isLeaving: false });
  }
}

// The share of the track a runner leaves burning behind it.
const TAIL = 0.24;
// Seconds a runner takes to light up or to burn out.
const LIGHT_UP_SECONDS = 0.6;
const PIXELS_PER_SECOND = 105;

/**
 * Moves the runners on by `seconds` at `pace`: 1 is full speed, 0 a page that stands still, on which they only light up
 * or burn out. Infinity gives each its full light at once.
 */
export function advanceTrackRunners(runners: Map<string, TrackRunner>, layout: CinderTrackLayout, seconds: number, pace = 1): void {
  const step = PIXELS_PER_SECOND / (layout.length * layout.pointAt(1, 0).scale);
  for (const [id, runner] of runners) {
    runner.power = clamp(runner.power + (runner.isLeaving ? -seconds : seconds) / LIGHT_UP_SECONDS, 0, 1);
    if (runner.isLeaving && runner.power === 0) runners.delete(id);
    else if (pace > 0) {
      // Where the arms leave the column, one that waits goes on until it can be seen.
      const isInSight = layout.pointAt(runner.along, 0).x < layout.bounds.left + layout.bounds.width;
      if (!runner.isWaiting || !isInSight) runner.along = (runner.along + step * seconds * pace) % 1;
    }
  }
}

/** Where the ember that is there while nobody runs has got to: it strolls, and hurries where it is out of sight. */
export function strollOn(along: number, layout: CinderTrackLayout, seconds: number, pace: number): number {
  if (pace === 0) return along;
  const isInSight = layout.pointAt(along, 0).x < layout.bounds.left + layout.bounds.width;
  return (along + ((PIXELS_PER_SECOND * (isInSight ? 1 / 3 : 1)) / (layout.length * layout.pointAt(1, 0).scale)) * seconds * pace) % 1;
}

// ---------------------------
// The pictures: the whole track drawn once cold, once warm and once hot, all with the same coals.

type TrackPicture = 'cold' | 'warm' | 'hot';

type Rgb = readonly [number, number, number];
const HEAT_COLORS: ReadonlyArray<readonly [number, Rgb]> = [
  [0, [26, 19, 16]],
  [0.18, [74, 26, 14]],
  [0.4, [196, 58, 16]],
  [0.65, [255, 96, 31]],
  [0.85, [255, 164, 66]],
  [1, [255, 226, 150]],
];

function heatColor(heat: number): Rgb {
  const next = HEAT_COLORS.findIndex(([level]) => heat <= level);
  if (next === 0) return HEAT_COLORS[0]![1];
  if (next === -1) return HEAT_COLORS.at(-1)![1];
  const [low, from] = HEAT_COLORS[next - 1]!;
  const [high, to] = HEAT_COLORS[next]!;
  const share = (heat - low) / (high - low);
  return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share, from[2] + (to[2] - from[2]) * share];
}

const rgb = ([red, green, blue]: Rgb, light = 1, lift = 0) =>
  `rgb(${Math.min(255, Math.round(red * light + lift))} ${Math.min(255, Math.round(green * light + lift * 0.86))} ${Math.min(255, Math.round(blue * light + lift * 0.78))})`;

const hash = (a: number, b: number) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return value - Math.floor(value);
};
const noise = (x: number, seed: number) => {
  const cell = Math.floor(x);
  const share = (x - cell) ** 2 * (3 - 2 * (x - cell));
  return hash(cell, seed) * (1 - share) + hash(cell + 1, seed) * share;
};

export type Lump = { x: number; y: number; radius: number; along: number; shape: number };

/** The coals of a track, far ones first. The same track always gets the same coals. */
export function heapLumps(layout: CinderTrackLayout): Lump[] {
  const { bounds, halfWidth, length, lump } = layout;
  const step = lump * 0.8;
  const lumps: Lump[] = [];
  const rows = Math.ceil(length / step);
  const columns = Math.ceil((2 * halfWidth) / step);
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const random = (n: number) => hash(row + n * 0.37, column + n * 7.3);
      const s = (row + random(1) - 0.5) * step;
      const v = -halfWidth + (column + random(2) - 0.5) * step;
      if (s < 0 || s > length || Math.abs(v) > halfWidth * (0.93 + random(3) * 0.14)) continue;
      const toEnd = Math.min(s, length - s);
      if (layout.hasRoundEnds && toEnd < halfWidth && Math.hypot(halfWidth - toEnd, v) > halfWidth * (0.96 + random(3) * 0.1)) continue;
      const point = layout.pointAt(s / length, v / halfWidth);
      const radius = lump * (0.5 + random(4) * 0.3) * point.scale;
      if (point.x < bounds.left - radius || point.x > bounds.left + bounds.width + radius || point.y > bounds.top + bounds.height + radius) continue;
      lumps.push({ x: point.x, y: point.y, radius, along: s / length, shape: Math.floor(random(5) * SHAPES) });
    }
  }
  return lumps.sort((a, b) => a.y - b.y);
}

const CORNERS = 7;
const SHAPES = 16;
// A stamp is this many times as wide as its coal's radius: room for the light around it.
const STAMP_WIDTH = 2.7;

type Stamps = { light: HTMLCanvasElement | null; coals: HTMLCanvasElement[] };

/** The coals of one heat, each shape drawn once. Thousands of them are then stamped, which is much quicker than drawing them. */
function cutStamps(heat: number, radius: number, squash: number, isDark: boolean): Stamps {
  const size = Math.ceil(radius * STAMP_WIDTH);
  const paint = (draw: (context: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (context) {
      context.translate(size / 2, size / 2);
      context.scale(size / STAMP_WIDTH, size / STAMP_WIDTH);
      draw(context);
    }
    return canvas;
  };
  const light = heat < 0.05 ? null : paint((context) => {
    context.fillStyle = rgb(heatColor(Math.min(1, heat * 1.35)));
    context.beginPath();
    context.ellipse(0, 0.18, 1.25, squash * 1.1, 0, 0, 2 * Math.PI);
    context.fill();
  });
  const coals = Array.from({ length: SHAPES }, (_, shape) => paint((context) => {
    const tone = hash(shape, 6);
    const own = heat * (0.42 + tone * 0.75);
    context.beginPath();
    for (let i = 0; i < CORNERS; i += 1) {
      const angle = hash(shape, 5) * 2 * Math.PI + (i / CORNERS) * 2 * Math.PI;
      const reach = 0.78 + 0.34 * hash(i + shape * 9, tone * 7);
      context.lineTo(Math.cos(angle) * reach, -0.16 + Math.sin(angle) * reach * squash);
    }
    context.closePath();
    const body = heatColor(Math.min(1, own * 0.9));
    const shade = context.createLinearGradient(-0.5, -1, 0.4, 0.8);
    shade.addColorStop(0, rgb(body, 1, isDark ? 16 + tone * 16 : 26));
    shade.addColorStop(0.55, rgb(body, 0.82));
    shade.addColorStop(1, rgb(heatColor(Math.min(1, own * 1.25))));
    context.fillStyle = shade;
    context.fill();
    context.strokeStyle = heat > 0.12 ? rgb(heatColor(Math.min(1, heat * 1.2))) : 'rgb(0 0 0 / 0.45)';
    context.lineWidth = 0.08;
    context.stroke();
  }));
  return { light, coals };
}

// Even at rest a few stretches smoulder; the other two pictures burn all along.
const PICTURE_HEATS: Record<TrackPicture, readonly number[]> = { cold: [0, 0.03, 0.06, 0.09, 0.12], warm: [0.55], hot: [0.95] };

function drawPicture(context: CanvasRenderingContext2D, layout: CinderTrackLayout, lumps: readonly Lump[], picture: TrackPicture, scale: number, isDark: boolean): void {
  if (picture === 'cold') {
    // The ground under the coals, so no page shows between them.
    context.fillStyle = isDark ? 'rgb(11 8 7)' : 'rgb(30 22 19)';
    context.beginPath();
    const inset = layout.hasRoundEnds ? layout.halfWidth / layout.length : 0;
    for (const side of [0.86, -0.86]) {
      for (let i = 0; i <= 160; i += 1) {
        const share = side > 0 ? i / 160 : 1 - i / 160;
        const { x, y } = layout.pointAt(inset + (1 - 2 * inset) * share, side);
        context.lineTo(x, y);
      }
    }
    context.fill();
    for (const end of layout.hasRoundEnds ? [inset, 1 - inset] : []) {
      const { x, y } = layout.pointAt(end, 0);
      context.beginPath();
      context.arc(x, y, layout.halfWidth * 0.86, 0, 2 * Math.PI);
      context.fill();
    }
  }

  const largest = lumps.reduce((most, lump) => Math.max(most, lump.radius), 1) * scale;
  const stamps = PICTURE_HEATS[picture].map((heat) => cutStamps(heat, largest, layout.squash, isDark));
  const stampsAt = (along: number) => stamps[Math.round(noise(along * 26, 3) * noise(along * 9 + 5, 3) * (stamps.length - 1))];
  const stampOn = (image: HTMLCanvasElement, { x, y, radius }: Lump) =>
    context.drawImage(image, x - (radius * STAMP_WIDTH) / 2, y - (radius * STAMP_WIDTH) / 2, radius * STAMP_WIDTH, radius * STAMP_WIDTH);
  // The light between the coals first, then the coals.
  for (const lump of lumps) {
    const { light } = stampsAt(lump.along)!;
    if (light) stampOn(light, lump);
  }
  for (const lump of lumps) stampOn(stampsAt(lump.along)!.coals[lump.shape]!, lump);

  if (picture !== 'cold') return;
  // The chalk of the lanes, worn off in places.
  const steps = 420;
  for (const line of [-0.985, -1 / 3, 1 / 3, 0.985]) {
    const inset = layout.hasRoundEnds ? (layout.halfWidth * (1 - Math.sqrt(1 - line * line)) + 5) / layout.length : 0;
    for (let i = 0; i < steps; i += 1) {
      const along = i / steps;
      if (along < inset || along + 1 / steps > 1 - inset || hash(Math.floor(along * 190), line) < 0.12) continue;
      const from = layout.pointAt(along, line);
      const to = layout.pointAt(along + 1 / steps, line);
      context.strokeStyle = `rgb(243 236 228 / ${(isDark ? 0.2 : 0.34) * (0.6 + 0.4 * noise(along * 60, line))})`;
      context.lineWidth = Math.max(0.6, layout.halfWidth * from.scale * 0.048);
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
  }
}

/** One picture of a track, `scale` pixels per CSS pixel; null without a canvas to draw on. */
export function drawTrackPicture(layout: CinderTrackLayout, lumps: readonly Lump[], picture: TrackPicture, scale: number, isDark: boolean): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(layout.bounds.width * scale);
  canvas.height = Math.round(layout.bounds.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(scale, 0, 0, scale, -layout.bounds.left * scale, -layout.bounds.top * scale);
  drawPicture(context, layout, lumps, picture, scale, isDark);
  return canvas;
}

// ---------------------------
// The fire: each frame uncovers the warm and the hot picture where a runner is.

/** A soft round spot, opaque in the middle and `middle` of that halfway out, to stamp the fire's shape with. */
function softSpot(color: string, middle: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const fade = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, color);
  fade.addColorStop(0.45, color.replace(')', ` / ${middle})`));
  fade.addColorStop(1, color.replace(')', ' / 0)'));
  context.fillStyle = fade;
  context.fillRect(0, 0, 64, 64);
  return canvas;
}

export type TrackFire = {
  /**
   * Draws one frame. `rest` is the ember that glows while nobody runs, its light from 0 to 1; `now` is in seconds; `pace`,
   * 0-1, is how far a beat goes down: at 0 one that waits stands at its full light.
   */
  draw: (runners: Iterable<TrackRunner>, rest: { along: number; power: number }, now: number, pace: number) => void;
};

const SPOTS_PER_TAIL = 22;
const GLOWS_PER_TAIL = 5;
const SPARKS = 6;
// The share of the track over which fire fades towards both ends, so a head that begins its next lap does not jump.
const END_FADE = 0.03;

/** Where the fire `behind` a head burns, and how bright: what it left before its new lap is still on the last stretch. */
function fireBehind(head: number, behind: number): { along: number; light: number } {
  const along = (head - behind + 1) % 1;
  return { along, light: Math.min(1, along / END_FADE, (1 - along) / END_FADE) };
}

/** What draws the fire of a track onto `target`, a canvas of the pictures' size; null without a canvas to draw on. */
export function lightTrackFire(target: HTMLCanvasElement, layout: CinderTrackLayout, warm: HTMLCanvasElement, hot: HTMLCanvasElement, scale: number, isDark: boolean): TrackFire | null {
  const live = target.getContext('2d');
  const mask = document.createElement('canvas');
  mask.width = target.width;
  mask.height = target.height;
  const stencil = mask.getContext('2d');
  if (!live || !stencil) return null;
  const spot = softSpot('rgb(255 255 255)', 0.6);
  const light = softSpot('rgb(255 96 31)', 0.3);
  const { bounds } = layout;
  // Stamps `image` over (x, y), its half axes `along` in the direction (dx, dy) and `across` at right angles to it.
  const stamp = (context: CanvasRenderingContext2D, image: HTMLCanvasElement, x: number, y: number, along: number, across: number, alpha: number, dx = 1, dy = 0) => {
    context.globalAlpha = alpha;
    context.setTransform(dx * along * scale, dy * along * scale, -dy * across * scale, dx * across * scale, (x - bounds.left) * scale, (y - bounds.top) * scale);
    context.drawImage(image, -1, -1, 2, 2);
  };
  const clear = (context: CanvasRenderingContext2D) => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    context.clearRect(0, 0, target.width, target.height);
  };
  const laneCentre = (lane: number) => ((lane + 0.5) / LANES) * 2 - 1;
  const laneRadius = (along: number, across: number) => {
    const inner = layout.pointAt(along, across - 1 / LANES);
    const outer = layout.pointAt(along, across + 1 / LANES);
    return Math.hypot(outer.x - inner.x, outer.y - inner.y) / 2;
  };

  return {
    draw: (runners, rest, now, pace) => {
      const fires = [...runners].map((runner) => ({
        along: runner.along,
        across: laneCentre(runner.lane),
        tail: TAIL,
        // Someone who waits stands on the track and beats.
        power: runner.power * (runner.isWaiting ? 1 - 0.38 * pace * (1 - Math.cos((now / 2.4) * 2 * Math.PI)) : 1),
      }));
      if (rest.power > 0) fires.push({ along: rest.along, across: 0, tail: TAIL * 0.4, power: rest.power });

      clear(live);
      for (const picture of [warm, hot]) {
        const isHot = picture === hot;
        clear(stencil);
        for (const fire of fires) {
          const step = (fire.tail * (isHot ? 0.5 : 1)) / SPOTS_PER_TAIL;
          for (let i = SPOTS_PER_TAIL; i >= 0; i -= 1) {
            const { along, light: share } = fireBehind(fire.along, i * step);
            const { x, y } = layout.pointAt(along, fire.across);
            const next = layout.pointAt(along + step, fire.across);
            const gap = Math.hypot(next.x - x, next.y - y);
            const radius = laneRadius(along, fire.across) * (isHot ? 1.1 : 1.45);
            // As long as the way to the next one, so the tail has no beads.
            stamp(stencil, spot, x, y, Math.max(radius, gap * 1.3), radius, fire.power * share * (1 - i / SPOTS_PER_TAIL) ** (isHot ? 2 : 1.3) * 0.8, (next.x - x) / gap, (next.y - y) / gap);
          }
        }
        stencil.setTransform(1, 0, 0, 1, 0, 0);
        stencil.globalAlpha = 1;
        stencil.globalCompositeOperation = 'source-in';
        stencil.drawImage(picture, 0, 0);
        live.drawImage(mask, 0, 0);
      }

      // The light each fire throws around itself, and the sparks behind it.
      for (const fire of fires) {
        for (let i = 0; i < GLOWS_PER_TAIL; i += 1) {
          const behind = i / GLOWS_PER_TAIL;
          const { along, light: share } = fireBehind(fire.along, behind * fire.tail * 0.8);
          const { x, y, scale: size } = layout.pointAt(along, fire.across);
          const radius = layout.halfWidth * size * 4;
          stamp(live, light, x, y, radius, radius * (layout.squash < 0.9 ? 0.6 : 1), fire.power * share * (1 - behind) * (isDark ? 0.2 : 0.11));
        }
        for (let i = 0; i < SPARKS; i += 1) {
          const age = (now / (1.5 + i * 0.27) + i / SPARKS) % 1;
          const { along, light: share } = fireBehind(fire.along, fire.tail * (0.03 + 0.09 * i) * (0.4 + age * 0.6));
          const { x, y, scale: size } = layout.pointAt(along, fire.across);
          const rise = layout.halfWidth * size * 2.1 * age;
          const radius = clamp(layout.halfWidth * size * 0.072, 1.8, 3.8) * (1 - age * 0.5);
          stamp(live, light, x + Math.sin(i * 2.4 + age * 3) * rise * 0.3, y - rise, radius, radius, fire.power * share * (1 - age));
        }
      }
    },
  };
}
