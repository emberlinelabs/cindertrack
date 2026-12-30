import type { Place, Places, Room } from './places.ts';
import type { Rooms } from './rooms.ts';
import type { Watch } from './watch.ts';

export interface Looked {
  projectId: string;
  chatId?: string;
  /** Folders and files, always all of them. */
  paths: string[];
}
interface Page {
  room: string;
  looks: Map<string, { stop(): void; isOver: boolean }>;
  changed: Set<string>;
  timer?: NodeJS.Timeout;
}

/** One undertaking changes many folders, and each is told of by itself. */
const gathered = 50;

export type Looks = ReturnType<typeof createLooks>;

/** What can be opened by nobody stands for the changes Git sees in the folder. */
const changes = '.git';

/**
 * What each open page looks at, and the word to it when that has changed. `hear` tells when the changes in a folder are to be read again. `there`: for a project on another computer, where
 * nothing can be watched: it tells when something was done to it from here; null for one of this computer.
 */
export function createLooks(rooms: Pick<Rooms, 'of' | 'placesOf'>, watch: Watch, hear?: (folder: Room, tell: () => void) => Promise<() => void>, there?: (projectId: string, tell: () => void) => (() => void) | null) {
  const pages = new Map<object, Page>();

  /** Null: it cannot be looked at. A file that is not there (any more) can, by the place it would have. */
  async function placeOf(places: Places, room: Room, name: string): Promise<Place | null> {
    return places.at(room, name).catch((error) => (error.code === 'gone' ? places.slot(room, name).catch(() => null) : null));
  }

  function end(page: Page, names: Iterable<string>): void {
    for (const name of names) {
      const look = page.looks.get(name)!;
      look.isOver = true;
      look.stop();
      page.looks.delete(name);
      page.changed.delete(name);
    }
  }

  function leave(who: object): void {
    const page = pages.get(who);
    if (!page) return;
    clearTimeout(page.timer);
    end(page, [...page.looks.keys()]);
    pages.delete(who);
  }

  return {
    /** Settles when all of them are watched. What was looked at before and is not among them any more is let go. */
    async look(who: object, { projectId, chatId, paths }: Looked, tell: (paths: string[]) => void): Promise<void> {
      const room = JSON.stringify([projectId, chatId]);
      if (pages.get(who)?.room !== room) leave(who);
      const page: Page = pages.get(who) ?? { room, looks: new Map(), changed: new Set() };
      pages.set(who, page);
      const wanted = new Set(paths);
      end(page, [...page.looks.keys()].filter((name) => !wanted.has(name)));

      const fresh = [...wanted].filter((name) => !page.looks.has(name)).map((name) => {
        const look = { stop: () => {}, isOver: false };
        page.looks.set(name, look);
        return { name, look };
      });
      if (fresh.length === 0) return;
      // No such project or chat: the page hears it from what it asks for.
      const folder = await rooms.of(projectId, chatId ?? null).catch(() => null);
      if (folder === null) return end(page, fresh.filter(({ look }) => !look.isOver).map(({ name }) => name));
      await Promise.all(
        fresh.map(async ({ name, look }) => {
          const tellOfIt = () => {
            if (look.isOver) return;
            page.changed.add(name);
            page.timer ??= setTimeout(() => {
              page.timer = undefined;
              if (page.changed.size > 0) tell([...page.changed]);
              page.changed.clear();
            }, gathered);
          };
          const letGo = there?.(projectId, tellOfIt);
          if (letGo) return void (look.stop = letGo);
          if (name === changes) {
            const stop = (await hear?.(folder, tellOfIt).catch(() => null)) ?? (() => {});
            if (look.isOver) stop();
            else look.stop = stop;
            return;
          }
          const place = await placeOf(rooms.placesOf(projectId), folder, name);
          if (look.isOver) return;
          // Forgotten, so that the next list tries again.
          if (!place) return void page.looks.delete(name);
          look.stop = watch.watch(place, tellOfIt);
        }),
      );
    },
    leave,
    close(): void {
      for (const who of [...pages.keys()]) leave(who);
      watch.close();
    },
  };
}
