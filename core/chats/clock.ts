export interface Clock {
  now(): number;
  /** Calls once at this moment, or soon after it. Gives back what calls it off. */
  at(time: number, work: () => void): () => void;
}

const minute = 60_000;

export const systemClock: Clock = {
  now: Date.now,
  at(time, work) {
    let timer: NodeJS.Timeout;
    // Timers stand still while the computer sleeps, so the clock is looked at every minute.
    const look = () => {
      const left = time - Date.now();
      if (left <= 0) return work();
      timer = setTimeout(look, Math.min(left, minute));
      timer.unref();
    };
    timer = setTimeout(look, 0);
    return () => clearTimeout(timer);
  },
};
