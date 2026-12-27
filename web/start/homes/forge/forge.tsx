import type { CSSProperties } from 'react';
import './forge.css';
import '../asleep.css';

/** Sparks off the coals: the first six fly while the bed smoulders, all twelve while somebody works. */
const sparks = [
  { left: '50%', size: 3, duration: '9.1s', delay: '-0.4s', drift: '-2.5rem' },
  { left: '38%', size: 2.5, duration: '11.3s', delay: '-6.9s', drift: '3rem' },
  { left: '63%', size: 2.5, duration: '10.3s', delay: '-3.6s', drift: '2rem' },
  { left: '44%', size: 2, duration: '8.3s', delay: '-5.1s', drift: '3.5rem' },
  { left: '57%', size: 3, duration: '12.7s', delay: '-9.2s', drift: '-3rem' },
  { left: '30%', size: 2, duration: '9.7s', delay: '-2.8s', drift: '-2rem' },
  { left: '70%', size: 2, duration: '7.9s', delay: '-4.2s', drift: '-3.5rem' },
  { left: '47%', size: 2.5, duration: '7.3s', delay: '-1.5s', drift: '1.5rem' },
  { left: '54%', size: 2, duration: '8.9s', delay: '-6.1s', drift: '4rem' },
  { left: '41%', size: 2.5, duration: '10.7s', delay: '-8.3s', drift: '-4rem' },
  { left: '66%', size: 2.5, duration: '9.9s', delay: '-7.4s', drift: '2.5rem' },
  { left: '34%', size: 2.5, duration: '8.1s', delay: '-0.9s', drift: '3rem' },
] as const;

/** A bed of coals along the foot of the page, on a phone along the top of the box; how it glows and what flies says whether somebody works. */
export const Forge = () => (
  <div className="forge-bed">
    <span className="forge-bed-glow" />
    {sparks.map(({ left, size, duration, delay, drift }) => (
      <span key={left} className="forge-spark" style={{ left, width: size, height: size, '--spark-duration': duration, '--spark-delay': delay, '--spark-drift': drift } as CSSProperties} />
    ))}
    <span className="forge-coals" />
    <span className="forge-coals forge-coals-flare" />
  </div>
);
