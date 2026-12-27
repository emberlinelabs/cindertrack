import type { TestContext } from 'node:test';

/** The same numbers for the same seed: a run that failed can be run again with SEED=… */
export function dice(t: Pick<TestContext, 'diagnostic'>): (below: number) => number {
  let state = Number(process.env.SEED ?? Math.floor(Math.random() * 2 ** 31));
  t.diagnostic(`SEED=${state}`);
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}
