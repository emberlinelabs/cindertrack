const steps = [0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5];

/** Whether a cap can go no further one way: up from never, down from the first step. */
export const endOf = (cap: number | null): 1 | -1 | false => (cap === null ? 1 : cap <= steps[0]! + 1e-9 ? -1 : false);
/** The next share of the week to stop at. Beyond the last one nothing stops (null), and from there it goes back to it. */
export function nextStep(cap: number | null, by: 1 | -1): number | null {
  if (cap === null) return by < 0 ? steps.at(-1)! : null;
  if (by > 0) return steps.find((step) => step > cap + 1e-9) ?? null;
  return steps.findLast((step) => step < cap - 1e-9) ?? steps[0]!;
}
