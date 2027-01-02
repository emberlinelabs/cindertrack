import { useState, type AnimationEvent, type CSSProperties } from 'react';
import './fuse.css';

const byOneClock = ({ currentTarget }: AnimationEvent<HTMLElement>) => { for (const one of currentTarget.getAnimations({ subtree: true })) one.startTime = 0; };

/**
 * The cord at an edge of what it belongs to, which has to be `position: relative`. `left`, from 0 to 1, is the cache time left; without it
 * nothing is warm and nothing is there. While an agent works a light runs along the whole of it. `rim`: it burns along the upper rim of a box, round its corners.
 * `down`: the light runs down a line that leads to the box, and goes on along its rim: these two keep one clock, whenever each of them began.
 */
export function Fuse({ left, working = false, rim = false, down = false }: { left?: number; working?: boolean; rim?: boolean; down?: boolean }) {
  // Ten chats at work do not flash in step.
  const [at] = useState(() => Math.random());
  const cold = !working && !left;
  const low = !working && left !== undefined && left > 0 && left <= 0.04;
  return <i className="fuse" data-working={working || undefined} data-cold={cold || undefined} data-low={low || undefined} data-rim={rim || undefined} data-down={down || undefined} aria-hidden="true" onAnimationStart={rim || down ? byOneClock : undefined} style={{ '--left': left ?? 0, '--at': at } as CSSProperties}>{rim && working && <i />}</i>;
}
