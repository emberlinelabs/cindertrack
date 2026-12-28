import type { HowShown, Show } from '../../protocol/screen.ts';
import { newId } from '../../protocol/ids.ts';
import type { ServerFrame } from '../../protocol/wire.ts';

/** A page that is open somewhere, and the chat it shows. */
export interface Viewer {
  screen: { visible: boolean; chatId: string | null };
  send(frame: string): void;
}
/** `later`: no window that can open it has the chat before it, and it opens for the first that does. `nobody`: there is a window, but it said nothing. */
export type Became = HowShown | 'later' | 'nobody';

interface Asked {
  left: Set<Viewer>;
  best: Became;
  end(how: Became): void;
}

/** Who comes back after that has other things in mind. */
const longest = 60 * 60_000;

/** What agents put before the person: it is said to the windows, and they decide. Nothing of it is kept over a restart, for then nobody is waiting for it. */
export function createShows({ now, patience = 1500 }: { now(): number; /** How long a window may take to answer. */ patience?: number }) {
  const viewers = new Set<Viewer>();
  const asked = new Map<string, Asked>();
  const waiting = new Map<string, { frame: string; until: number }>();

  function heard(viewer: Viewer, id: string, how: HowShown | null): void {
    const its = asked.get(id);
    if (!its?.left.delete(viewer)) return;
    if (how === 'shown') return its.end('shown');
    if (how) its.best = how;
    if (its.left.size === 0) its.end(its.best);
  }

  return {
    /** A window came, or shows something else now. */
    look(viewer: Viewer): void {
      viewers.add(viewer);
      const { visible, chatId } = viewer.screen;
      const its = visible && chatId !== null ? waiting.get(chatId) : undefined;
      if (!its) return;
      waiting.delete(chatId!);
      if (now() < its.until) viewer.send(its.frame);
    },
    leave(viewer: Viewer): void {
      viewers.delete(viewer);
      for (const id of [...asked.keys()]) heard(viewer, id, null);
    },
    heard,
    show(chatId: string, what: Show, { closed = false } = {}): Promise<Became> {
      const id = newId();
      const frame = JSON.stringify({ type: 'show', id, chatId, what, ...(closed && { closed }) } satisfies ServerFrame);
      const left = new Set([...viewers].filter(({ screen }) => screen.visible && screen.chatId === chatId));
      waiting.delete(chatId);
      if (left.size === 0) {
        if (closed) return Promise.resolve('nobody');
        waiting.set(chatId, { frame, until: now() + longest });
        return Promise.resolve('later');
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => its.end(its.best), patience);
        const its: Asked = {
          left,
          best: 'nobody',
          end(how) {
            clearTimeout(timer);
            asked.delete(id);
            resolve(how);
          },
        };
        asked.set(id, its);
        for (const viewer of left) viewer.send(frame);
      });
    },
    close(): void {
      for (const its of [...asked.values()]) its.end(its.best);
    },
  };
}
export type Shows = ReturnType<typeof createShows>;
