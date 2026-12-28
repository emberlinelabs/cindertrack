/**
 * Lets the calls of Antigravity's program through one by one. Its state only says that something is asked, not what: with one call let through at a time it
 * can be about nothing else, and no other question can open under a key that is on its way.
 */
export function gateOf() {
  let now: string | null = null;
  let isShut = false;
  let line: { id: string; pass(isIn: boolean): void }[] = [];
  const next = () => {
    if (now !== null || isShut) return;
    const first = line.shift();
    if (!first) return;
    now = first.id;
    first.pass(true);
  };
  return {
    /** The call that was let through and is not settled yet. */
    get now() { return now; },
    /** Resolves when it is its turn, with false when it was given up before. */
    enter: (id: string, gone: AbortSignal) => new Promise<boolean>((resolve) => {
      const one = { id, pass: resolve };
      line.push(one);
      gone.addEventListener('abort', () => {
        line = line.filter((other) => other !== one);
        resolve(false);
      }, { once: true });
      next();
    }),
    settle(id: string): void {
      if (now !== id) return;
      now = null;
      next();
    },
    /** The turn is over. */
    clear(): void {
      now = null;
      for (const one of line.splice(0)) one.pass(false);
    },
    /** Nobody passes meanwhile. */
    async alone<T>(work: () => Promise<T>): Promise<T> {
      isShut = true;
      try {
        return await work();
      } finally {
        isShut = false;
        next();
      }
    },
  };
}
