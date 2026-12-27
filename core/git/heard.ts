import { watch as watchFolder } from 'node:fs';
import { spotOf } from './look.ts';
import { watchChanges, type Watch, type Watched } from './watch.ts';

/**
 * Everything below a folder, as the system tells it.
 * shortcut: on Linux Node sets one watch for each folder, also in `node_modules`; when the system has no more of them nothing is told, and the
 * changes are read again after acts, turns and when somebody comes back. To be done by hand when somebody runs a large project there.
 */
const below: Watch = (place, tell) => {
  try {
    const watcher = watchFolder(place, { recursive: true }, (_, name) => tell(name === null ? null : [String(name).replaceAll('\\', '/')]));
    watcher.on('error', () => watcher.close());
    return () => watcher.close();
  } catch {
    return () => {};
  }
};

interface Checkout {
  tells: Set<() => void>;
  watched: Promise<Watched>;
}

/** Who wants to hear when the changes of a checkout are to be read again. One watch for each, however many ask. */
export function createHeard(watch: Watch = below) {
  const checkouts = new Map<string, Checkout>();

  return {
    /** `folder` may lie anywhere in the checkout. Gives back what ends it; outside of every repository nothing is ever told. */
    async hear(folder: string, tell: () => void): Promise<() => void> {
      const spot = await spotOf(folder);
      if (!spot) return () => {};
      const { top } = spot;
      let mine = checkouts.get(top);
      if (!mine) {
        const tells = new Set<() => void>();
        const watched = watchChanges(top, () => tells.forEach((one) => one()), watch);
        checkouts.set(top, (mine = { tells, watched }));
        watched.catch(() => checkouts.delete(top));
      }
      const { tells, watched } = mine;
      tells.add(tell);
      await watched;
      return () => {
        if (!tells.delete(tell) || tells.size > 0) return;
        checkouts.delete(top);
        void watched.then(({ stop }) => stop());
      };
    },
    /** Something was done there from one window; the others look again. */
    acted(folder: string): void {
      void checkouts.get(folder)?.watched.then(({ poke }) => poke(), () => {});
    },
  };
}
