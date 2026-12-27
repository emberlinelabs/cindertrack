import type { Stuck } from '../../protocol/git.ts';

export type { Stuck };
/** Thrown where a landing cannot go on. */
export class Stop extends Error {
  readonly stuck: Stuck;
  constructor(stuck: Stuck) {
    super(`${stuck.kind}: ${JSON.stringify(stuck)}`);
    this.stuck = stuck;
  }
}
