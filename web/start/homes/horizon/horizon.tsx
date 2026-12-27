import type { CSSProperties } from 'react';
import type { GroundProps } from '../living.ts';
import './horizon.css';
import '../asleep.css';

/** Of the planet, in widths of the page; horizon.css draws the disc as large. */
const radius = 1.6;

/** Stars as shadows of two dots, so that a whole sky is two layers; the two twinkle in turn. The golden ratio spreads them evenly without a row or a heap. */
const stars = [0, 1].map((layer) => Array.from({ length: 44 }, (_, index) => {
  const at = index * 2 + layer + 1;
  const x = ((at * 0.618034) % 1) * 100;
  const y = ((at * 0.754878) % 1) ** 1.3 * 62;
  const weight = (at * 0.569841) % 1;
  return `${x.toFixed(1)}cqw ${y.toFixed(1)}cqh 0 ${(weight * weight * 0.5).toFixed(2)}px color-mix(in oklab, var(--ink) ${Math.round(25 + weight * 60)}%, transparent)`;
}).join(', '));

const skyAt = (hour: number) => (hour >= 5 && hour < 8 ? 'dawn' : hour >= 8 && hour < 17 ? 'day' : hour >= 17 && hour < 20 ? 'dusk' : 'night');

/** From the left at dawn to the right at dusk, and how far the edge has curved down there. */
function sunAt(hour: number): CSSProperties {
  const x = hour >= 5 && hour < 20 ? 0.22 + ((hour - 5) / 15) * 0.56 : 0.72;
  const drop = radius - Math.sqrt(radius ** 2 - (x - 0.5) ** 2);
  return { '--sun-x': `${(x * 100).toFixed(1)}cqw`, '--sun-drop': `${(drop * 100).toFixed(2)}cqw` } as CSSProperties;
}

/** The edge of a planet across the whole page, just above the box, with the ember sun where the hour of the day puts it. */
export function Horizon({ opens }: GroundProps) {
  // A page left open gets another sky when something on it changes.
  const hour = new Date().getHours();
  return (
    <div className="horizon-sky" data-sky={skyAt(hour)} data-sunrise={opens || undefined} style={sunAt(hour)}>
      {stars.map((shadows, layer) => <span key={layer} className="horizon-stars" style={{ boxShadow: shadows }} />)}
      <span className="horizon-glow" data-once="" />
      <span className="horizon-sun" />
      <span className="horizon-planet" data-once="" />
    </div>
  );
}
