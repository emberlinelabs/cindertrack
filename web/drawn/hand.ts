import { clamp, mix } from './stage.ts';

/** A place; with `true` it is a corner. */
export type Point = readonly [x: number, y: number, isCorner?: boolean];

export const smooth = (x: number): number => { const p = clamp(x); return p * p * (3 - 2 * p); };

// How a curve runs through its points: Hobby's splines, as METAFONT has them.
const rho = (a: number, b: number) => (2 + Math.SQRT2 * (Math.sin(a) - Math.sin(b) / 16) * (Math.sin(b) - Math.sin(a) / 16) * (Math.cos(a) - Math.cos(b)))
  / (3 * (1 + 0.5 * (Math.sqrt(5) - 1) * Math.cos(a) + 0.5 * (3 - Math.sqrt(5)) * Math.cos(b)));
function smoothRun(p: readonly Point[], step: number, out: Point[]): void {
  const n = p.length - 1;
  const far: number[] = [], angle: number[] = [], psi = new Array<number>(n + 1).fill(0), theta = new Array<number>(n + 1).fill(0);
  for (let k = 0; k < n; k++) {
    const [dx, dy] = [p[k + 1]![0] - p[k]![0], p[k + 1]![1] - p[k]![1]];
    far[k] = Math.hypot(dx, dy) || 1e-6;
    angle[k] = Math.atan2(dy, dx);
  }
  for (let k = 1; k < n; k++) { const turn = angle[k]! - angle[k - 1]!; psi[k] = Math.atan2(Math.sin(turn), Math.cos(turn)); }
  if (n > 1) {
    const [c, r] = [[1], [-psi[1]!]];
    for (let k = 1; k <= n; k++) {
      const [A, B, C, R] = k === n ? [1, 1, 0, 0] : [1 / far[k - 1]!, 2 / far[k - 1]! + 2 / far[k]!, 1 / far[k]!, (-2 * psi[k]!) / far[k - 1]! - psi[k + 1]! / far[k]!];
      const m = B - A * c[k - 1]!;
      c[k] = C / m;
      r[k] = (R - A * r[k - 1]!) / m;
    }
    theta[n] = r[n]!;
    for (let k = n - 1; k >= 0; k--) theta[k] = r[k]! - c[k]! * theta[k + 1]!;
  }
  for (let k = 0; k < n; k++) {
    const [a, b] = [theta[k]!, -psi[k + 1]! - theta[k + 1]!];
    const [u, v] = [rho(a, b) * far[k]!, rho(b, a) * far[k]!];
    const [[x0, y0], [x3, y3]] = [p[k]!, p[k + 1]!];
    const [x1, y1, x2, y2] = [x0 + u * Math.cos(angle[k]! + a), y0 + u * Math.sin(angle[k]! + a), x3 - v * Math.cos(angle[k]! - b), y3 - v * Math.sin(angle[k]! - b)];
    const many = Math.max(2, Math.ceil((far[k]! * 1.3) / step));
    for (let i = out.length ? 1 : 0; i <= many; i++) {
      const t = i / many, q = 1 - t;
      out.push([q * q * q * x0 + 3 * q * q * t * x1 + 3 * q * t * t * x2 + t * t * t * x3, q * q * q * y0 + 3 * q * q * t * y1 + 3 * q * t * t * y2 + t * t * t * y3]);
    }
  }
}
export function curve(points: readonly Point[], step = 4): Point[] {
  const out: Point[] = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) if (points[i]![2] || i === points.length - 1) {
    smoothRun(points.slice(from, i + 1), step, out);
    from = i;
  }
  return out;
}
/** How far along each point lies. */
function lengths(p: readonly Point[]): Float64Array {
  const s = new Float64Array(p.length);
  for (let i = 1; i < p.length; i++) s[i] = s[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
  return s;
}
/** The same curve in `count` points, evenly apart. */
export function even(p: readonly Point[], count: number): Point[] {
  const s = lengths(p), whole = s[s.length - 1]!, out: Point[] = [];
  for (let i = 0, k = 1; i < count; i++) {
    const at = (whole * i) / (count - 1);
    while (k < p.length - 1 && s[k]! < at) k++;
    const f = clamp((at - s[k - 1]!) / (s[k]! - s[k - 1]! || 1));
    out.push([mix(p[k - 1]![0], p[k]![0], f), mix(p[k - 1]![1], p[k]![1], f)]);
  }
  return out;
}

/** Noise that is the same every time. */
const dice = (n: number) => { let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise = (seed: number, x: number) => { const k = Math.floor(x); return mix(dice(seed * 7919 + k), dice(seed * 7919 + k + 1), smooth(x - k)) * 2 - 1; };

interface Ink { width: number; color: string | ((index: number) => string); seed: number; /** Another number, another drawing of the same line. */ boil?: number; at?: number; /** So long its ends grow thin. */ tail?: number; tip?: number; to?: number }
/** Lays a line of ink: thicker where the hand goes down or slows in a bend, thin at its ends. */
export function ink(ctx: CanvasRenderingContext2D, p: readonly Point[], { width, color, seed, boil = 0, at = 0, tail = 34, tip = 34, to = p.length - 1 }: Ink): void {
  if (to < 1) return;
  const s = lengths(p), whole = s[p.length - 1]!, end = p.length - 1;
  if (typeof color === 'string') ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  let last: [number, number, number] | null = null;
  for (let i = 0; i <= Math.min(end, to); i++) {
    const [low, high] = [Math.max(0, i - 2), Math.min(end, i + 2)];
    const [dx, dy] = [p[high]![0] - p[low]![0], p[high]![1] - p[low]![1]];
    const far = Math.hypot(dx, dy) || 1, bend = clamp((1 - far / (s[high]! - s[low]! || 1)) * 6), u = at + s[i]!;
    let r = (width / 2) * (0.9 + 0.2 * (dy / far) + 0.14 * bend + 0.09 * noise(seed + 50, u / 46) + 0.05 * noise(seed + 60 + boil, u / 9));
    if (tail) r *= mix(0.3, 1, smooth(s[i]! / tail));
    if (tip) r *= mix(0.3, 1, smooth((whole - s[i]!) / tip));
    r = Math.max(0.6, r);
    const [x, y] = [p[i]![0] + 1.3 * noise(seed + 10 * boil, u / 58), p[i]![1] + 1.3 * noise(seed + 10 * boil + 5, u / 58)];
    // One short stroke after the other: a single shape of thousands of pieces gets hairline cracks.
    if (last && Math.abs(x - last[0]) + Math.abs(y - last[1]) > 0.01) {
      ctx.beginPath();
      if (typeof color === 'function') ctx.strokeStyle = color(i);
      ctx.lineWidth = r + last[2];
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    last = [x, y, r];
  }
}
/** The index a hand has reached at a part of its time: it is slow in the bends. */
export function reached(p: readonly Point[], part: number): number {
  const cost = new Float64Array(p.length);
  for (let i = 1; i < p.length; i++) {
    const [a, b, c] = [p[Math.max(0, i - 2)]!, p[i]!, p[Math.min(p.length - 1, i + 2)]!];
    const [x0, y0, x1, y1] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    cost[i] = cost[i - 1]! + Math.hypot(b[0] - p[i - 1]![0], b[1] - p[i - 1]![1]) * (1 + 1.6 * Math.min(1, Math.abs(Math.atan2(x0 * y1 - y0 * x1, x0 * x1 + y0 * y1))));
  }
  const want = clamp(part) * cost[p.length - 1]!;
  return cost.findIndex((one) => one >= want);
}

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Between two colours, `#rrggbb` each. */
export const blend = (a: string, b: string, p: number): string => { const other = parts(b); return `rgb(${parts(a).map((one, i) => Math.round(mix(one, other[i]!, clamp(p)))).join(',')})`; };
