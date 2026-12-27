const lookEvery = 5_000;
/** A busy computer is late by seconds, one that slept by more. */
const least = 60_000;

/**
 * Timers stand still while the computer sleeps: a look that comes much too late says from when to when it did. `passed` goes on meanwhile, and stays
 * as it is when somebody only sets the clock.
 * shortcut: on Linux `passed` stands still too, so there, and while no core runs, a sleep counts as work; let the runners look, by a clock of the system, once somebody misses it.
 */
export function sleepWatch(now: () => number, slept: (from: number, to: number) => void, passed = () => performance.now()) {
  let last = passed();
  function look(): void {
    const gone = passed() - last;
    last += gone;
    const at = now();
    if (gone >= least) slept(at - gone, at);
  }
  const timer = setInterval(look, lookEvery).unref();
  return { look, close: () => clearInterval(timer) };
}
