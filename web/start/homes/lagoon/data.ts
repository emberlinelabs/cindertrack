// Static firefly, seabird, and organic palm-frond geometry for Summer Lagoon (LagoonScene).

type FrondSpec = {
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  ex: number;
  ey: number;
  count: number;
  span: number;
};

// Warm golden fireflies drifting near the coastal margins on summer nights; the last six wake up while a session runs.
// `outer` marks fireflies tucked at the outer edges or lower band so narrow phone viewports keep the greeting clear.
export const NIGHT_FIREFLIES = [
  { left: '7%', top: '56%', size: 4, outer: true, duration: '11s', pulse: '4.4s', delay: '-1.5s', dx: '1.6rem', dy: '-1.8rem' },
  { left: '14%', top: '44%', size: 3.5, outer: false, duration: '14s', pulse: '5.2s', delay: '-6.2s', dx: '-1.2rem', dy: '-1.5rem' },
  { left: '21%', top: '59%', size: 3, outer: true, duration: '12s', pulse: '3.9s', delay: '-3.4s', dx: '1.1rem', dy: '-2.1rem' },
  { left: '80%', top: '56%', size: 4, outer: true, duration: '13s', pulse: '4.8s', delay: '-8.1s', dx: '-1.5rem', dy: '-1.9rem' },
  { left: '88%', top: '46%', size: 3.5, outer: false, duration: '15s', pulse: '5.6s', delay: '-2.7s', dx: '1.3rem', dy: '-1.4rem' },
  { left: '93%', top: '58%', size: 3, outer: true, duration: '10.5s', pulse: '4.1s', delay: '-5.0s', dx: '-1.0rem', dy: '-1.7rem' },
  { left: '8%', top: '32%', size: 3, outer: true, duration: '13.5s', pulse: '4.6s', delay: '-9.4s', dx: '1.4rem', dy: '-1.2rem' },
  { left: '18%', top: '51%', size: 4, outer: false, duration: '11.5s', pulse: '3.7s', delay: '-4.3s', dx: '-1.3rem', dy: '-2.0rem' },
  { left: '25%', top: '42%', size: 3, outer: false, duration: '14.5s', pulse: '5.0s', delay: '-7.8s', dx: '0.9rem', dy: '-1.6rem' },
  { left: '76%', top: '41%', size: 3.5, outer: false, duration: '12.5s', pulse: '4.3s', delay: '-1.1s', dx: '-1.4rem', dy: '-1.5rem' },
  { left: '85%', top: '61%', size: 4, outer: true, duration: '13s', pulse: '3.8s', delay: '-6.7s', dx: '1.2rem', dy: '-2.2rem' },
  { left: '92%', top: '34%', size: 3, outer: true, duration: '15.5s', pulse: '5.4s', delay: '-10.2s', dx: '-1.1rem', dy: '-1.3rem' },
] as const;

// Distant coastal seabirds gliding quietly above the right-side headland in daylight only.
export const DAY_BIRDS = [
  { left: '66%', top: '50%', scale: 1.05, duration: '26s', delay: '-4s' },
  { left: '72%', top: '46%', scale: 0.82, duration: '31s', delay: '-14s' },
  { left: '78%', top: '52%', scale: 0.68, duration: '28s', delay: '-9s' },
] as const;

/** Builds SVG path geometry for one arching palm frond with gravity-drooping blades. */
function buildFrond(spec: FrondSpec) {
  const { sx, sy, cx, cy, ex, ey, count, span } = spec;
  const blades: string[] = [];
  for (let index = 0; index < count; index++) {
    const t = 0.08 + (index / (count - 1)) * 0.88;
    const inv = 1 - t;
    const x0 = inv * inv * sx + 2 * inv * t * cx + t * t * ex;
    const y0 = inv * inv * sy + 2 * inv * t * cy + t * t * ey;
    const txRaw = 2 * inv * (cx - sx) + 2 * t * (ex - cx);
    const tyRaw = 2 * inv * (cy - sy) + 2 * t * (ey - cy);
    const tLen = Math.hypot(txRaw, tyRaw) || 1;
    const tx = txRaw / tLen;
    const ty = tyRaw / tLen;
    const envelope = Math.sin(Math.PI * Math.pow(t, 0.75));
    const jitter = 1 + 0.07 * Math.sin(index * 8.9);
    const length = span * (34 + 62 * envelope) * jitter;
    const halfBase = span * (3.2 + 2.4 * envelope);

    for (const side of [1, -1] as const) {
      const nx = side === 1 ? -ty : ty;
      const ny = side === 1 ? tx : -tx;
      const bladeLen = side === 1 ? length : length * 0.78;
      const forward = side === 1 ? 0.42 + 0.25 * t : 0.62 + 0.22 * t;
      const outward = side === 1 ? 0.85 : 0.68;
      const droop = side === 1 ? 0.34 * bladeLen : 0.26 * bladeLen;

      const midX = x0 + (tx * forward * 0.55 + nx * outward * 0.62) * bladeLen;
      const midY = y0 + (ty * forward * 0.55 + ny * outward * 0.62) * bladeLen + droop * 0.25;
      const tipX = x0 + (tx * forward + nx * outward * 0.82) * bladeLen;
      const tipY = y0 + (ty * forward + ny * outward * 0.82) * bladeLen + droop;

      const bdx = tipX - x0;
      const bdy = tipY - y0;
      const bLen = Math.hypot(bdx, bdy) || 1;
      const bnx = -bdy / bLen;
      const bny = bdx / bLen;
      const midHalfW = halfBase * 0.92;

      const bx1 = x0 - tx * halfBase;
      const by1 = y0 - ty * halfBase;
      const bx2 = x0 + tx * halfBase;
      const by2 = y0 + ty * halfBase;

      const c1x = midX + bnx * midHalfW;
      const c1y = midY + bny * midHalfW;
      const c2x = midX - bnx * midHalfW;
      const c2y = midY - bny * midHalfW;

      blades.push(
        `M${bx1.toFixed(1)} ${by1.toFixed(1)} Q${c1x.toFixed(1)} ${c1y.toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)} Q${c2x.toFixed(1)} ${c2y.toFixed(1)} ${bx2.toFixed(1)} ${by2.toFixed(1)} Z`,
      );
    }
  }
  return { stem: `M${sx} ${sy} Q${cx} ${cy} ${ex} ${ey}`, blades };
}

export const LEFT_MAIN_FROND = buildFrond({ sx: -22, sy: -18, cx: 112, cy: 12, ex: 236, ey: 118, count: 19, span: 1.04 });
export const LEFT_SUB_FROND = buildFrond({ sx: -24, sy: -6, cx: 52, cy: 52, ex: 122, ey: 184, count: 15, span: 0.84 });
export const RIGHT_MAIN_FROND = buildFrond({ sx: -22, sy: -16, cx: 92, cy: 14, ex: 186, ey: 102, count: 16, span: 0.9 });
