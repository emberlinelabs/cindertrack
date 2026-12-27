import { statSync, watch as watchFolder, type Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { unfinished } from './list.ts';
import type { Place } from './places.ts';

/** Someone who looks at a folder (`name` is null) or at one file in it. */
interface Look {
  name: string | null;
  /** `isSeen`: by a look of our own, which may have seen what is being told of just now. */
  hear(isSeen?: boolean): void;
  /** How it looked when it was told of the last time. */
  last: string;
}
interface Watched {
  looks: Set<Look>;
  stop(): void;
}
type Start = (folder: string, hear: (what: string, name: string | null) => void) => { on(event: 'error', listener: () => void): unknown; close(): void };

export type Watch = ReturnType<typeof createWatch>;

/**
 * Tells when what somebody looks at has changed: the names in an open folder, or the text of an open file. What changed is for the one who
 * asked to read again. `quiet`: said once it is quiet for so long, and in a long flood every `longest`. `every`: how often it looks by
 * itself, because the system may be out of watches, and macOS drops what it has to tell, without a word, while many files are written
 * anywhere.
 */
export function createWatch({ quiet = 500, longest = 2_000, every = 5_000, start = watchFolder as Start } = {}) {
  /** One for each folder, however many look into it. A file is watched by its folder: it is replaced by each save. */
  const watched = new Map<string, Watched>();

  function begin(folder: string): Watched {
    const looks = new Set<Look>();
    let watcher: ReturnType<Start> | null = null;
    let isOver = false;
    const letGo = () => {
      watcher?.close();
      watcher = null;
    };

    function listen(): void {
      try {
        watcher = start(folder, (what, name) => {
          if (name?.startsWith(unfinished)) return;
          for (const look of looks) if (concerns(look, what, name)) look.hear();
          // Its own name is all that is said when the folder itself goes away.
          if (name === path.basename(folder)) void lookAround();
        });
        watcher.on('error', letGo);
      } catch {
        // Then only by looking.
      }
    }

    async function lookAround(): Promise<void> {
      const isThere = (await stat(folder).catch(() => null)) !== null;
      if (isOver) return;
      // One that comes back is another one, and has to be watched anew.
      if (!isThere) letGo();
      else if (!watcher) listen();
      looks.forEach((look) => void compare(folder, look));
    }

    listen();
    const timer = setInterval(lookAround, every).unref();
    return {
      looks,
      stop() {
        isOver = true;
        clearInterval(timer);
        letGo();
      },
    };
  }

  return {
    /** Gives back what ends it. */
    watch(place: Place, tell: () => void): () => void {
      const stats = statSync(place.real, { throwIfNoEntry: false });
      const isFolder = stats?.isDirectory() ?? false;
      const folder = isFolder ? place.real : path.dirname(place.real);
      let timer: NodeJS.Timeout | undefined;
      let first: number | null = null;
      let isHeard = false;
      const look: Look = {
        name: isFolder ? null : path.basename(place.real).normalize('NFC'),
        last: signIn(stats),
        hear(isSeen = false) {
          if (!isSeen) isHeard = true;
          first ??= performance.now();
          clearTimeout(timer);
          timer = setTimeout(say, Math.max(0, Math.min(quiet, first + longest - performance.now()))).unref();
        },
      };
      let isOver = false;
      async function say(): Promise<void> {
        const mustTell = isHeard;
        isHeard = false;
        first = null;
        // Before it is told: whatever comes after this is seen as new.
        const sign = await signOf(folder, look);
        const isNew = sign !== look.last;
        look.last = sign;
        if (!isOver && (mustTell || isNew)) tell();
      }

      const there = watched.get(folder) ?? begin(folder);
      watched.set(folder, there);
      there.looks.add(look);
      return () => {
        isOver = true;
        clearTimeout(timer);
        there.looks.delete(look);
        if (there.looks.size > 0) return;
        there.stop();
        if (watched.get(folder) === there) watched.delete(folder);
      };
    },
    /** How many folders are watched. */
    count: () => watched.size,
    close(): void {
      for (const { stop } of watched.values()) stop();
      watched.clear();
    },
  };
}

function concerns({ name: looked }: Look, what: string, name: string | null): boolean {
  if (name === null) return true;
  if (looked !== null) return name.normalize('NFC') === looked;
  // New text in a file changes nothing about the names, but what Git ignores may be marked anew.
  return what === 'rename' || name === '.gitignore';
}

async function compare(folder: string, look: Look): Promise<void> {
  if ((await signOf(folder, look)) !== look.last) look.hear(true);
}

const signOf = async (folder: string, { name }: Look) => signIn(await stat(name === null ? folder : path.join(folder, name)).catch(() => undefined));
const signIn = (stats: Stats | undefined) => (stats ? `${stats.ino} ${stats.mtimeMs} ${stats.size}` : 'gone');
