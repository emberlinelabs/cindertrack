/** A time in which nobody worked: a person was waited for, or the computer slept. `to` null: it goes on. */
export interface Pause {
  from: number;
  to: number | null;
}

/** How much of this time was pause. Two at once count once. */
export function pausedIn(from: number, to: number, pauses: readonly Pause[]): number {
  let [sum, until] = [0, from];
  for (const pause of [...pauses].sort((a, b) => a.from - b.from)) {
    const [start, end] = [Math.max(pause.from, until), Math.min(to, pause.to ?? to)];
    if (end <= start) continue;
    sum += end - start;
    until = end;
  }
  return sum;
}

/** How long was worked in this time. All that says so says it by this: a talk, a list, a goal and the flow. */
export const workedIn = (from: number, to: number, pauses: readonly Pause[]): number => to - from - pausedIn(from, to, pauses);

/** Since when it would have gone on without its pauses, those that are over: for a clock that shows how long is worked by now. */
export const movedOn = (from: number, pauses: readonly Pause[]): number => from + pausedIn(from, Infinity, pauses.filter(({ to }) => to !== null));
