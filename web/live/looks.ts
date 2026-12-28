import { useEffect, useEffectEvent, useRef } from 'react';
import type { ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import { here } from './here.ts';
import { useOnScreen } from './on-screen.ts';
import { chatThere } from './not-yet.ts';

/** Whose files: a project's, or with a chat those of the folder it works in. */
export interface FilesOf {
  projectId: string;
  chatId?: string;
}
interface Looker extends FilesOf {
  paths: string[];
  changed(paths: string[]): void;
}

const most = 2000;

export type Looks = ReturnType<typeof createLooks>;

/** What the parts of this page look at. The core gets one list for all of them, and one page has one folder open at a time. */
export function createLooks(send: (frame: ClientFrame) => void) {
  const lookers = new Set<Looker>();
  let last: FilesOf | null = null;
  let isSaying = false;

  function frame(): ClientFrame | null {
    const newest = [...lookers].at(-1) ?? last;
    if (!newest) return null;
    const { projectId, chatId } = (last = newest);
    const mine = [...lookers].filter((one) => one.projectId === projectId && one.chatId === chatId);
    // shortcut: with more than 2,000 folders open at once the last ones are renewed only by hand; to be sent in parts when somebody has them.
    return { type: 'look', projectId, chatId: chatThere(chatId), paths: [...new Set(mine.flatMap(({ paths }) => paths))].slice(0, most) };
  }
  /** Once for all that ends and begins together: a watch that is let go and taken up again could miss something in between. */
  function say(): void {
    if (isSaying) return;
    isSaying = true;
    queueMicrotask(() => {
      isSaying = false;
      const all = frame();
      if (all) send(all);
    });
  }

  return {
    /** `changed`: read these again. To be called before the first reading, so that nothing falls in between. Gives back what ends it. */
    look(looker: Looker): () => void {
      lookers.add(looker);
      say();
      return () => {
        lookers.delete(looker);
        say();
      };
    },
    hear(told: ServerFrame): void {
      if (told.type !== 'files-changed') return;
      const seen = new Set(told.paths);
      for (const one of [...lookers]) {
        const paths = one.projectId === told.projectId ? one.paths.filter((path) => seen.has(path)) : [];
        if (paths.length > 0) one.changed(paths);
      }
    },
    /** What a new line has to be told. Nobody knows what happened while there was none. */
    again(): ClientFrame[] {
      const all = lookers.size > 0 ? frame() : null;
      for (const one of [...lookers]) one.changed(one.paths);
      return all ? [all] : [];
    },
  };
}

/** Looks at these as long as the component stands and is on the screen. */
export function useLook({ projectId, chatId }: FilesOf, paths: string[], changed: (paths: string[]) => void): void {
  const { looks } = here();
  const tell = useEffectEvent(changed);
  // No path holds a zero byte.
  const all = paths.length > 0 ? paths.join('\0') : null;
  const isOnScreen = useOnScreen();
  const wasAway = useRef(false);
  useEffect(() => {
    if (!isOnScreen) wasAway.current = true;
    if (all === null || !isOnScreen) return;
    const its = all.split('\0');
    const end = looks.look({ projectId, chatId, paths: its, changed: (some) => tell(some) });
    // Nobody told of what happened meanwhile.
    if (wasAway.current) tell(its);
    wasAway.current = false;
    return end;
  }, [looks, projectId, chatId, all, isOnScreen]);
}
