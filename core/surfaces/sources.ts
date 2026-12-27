import { unwatchFile, watchFile } from 'node:fs';
import path from 'node:path';

import type { BindingRow, SurfaceRow } from '../store/surfaces.ts';
import type { Actions, Place } from './actions.ts';

/** How often a file is looked at while somebody looks at the surface. */
const fileEvery = 500;
/** Whoever turns to a surface again within this time finds what stood there. */
const freshFor = 10_000;

export type Sources = ReturnType<typeof sourcesOf>;

/**
 * Keeps what a surface shows up to date without its agent. A source works while somebody looks; a command with a clock also when nobody does,
 * because that was agreed to, until its surface is closed or its chat is put away and it is not pinned.
 */
export function sourcesOf(ports: {
  actions: Actions;
  bindings(surfaceId: string): BindingRow[];
  surface(surfaceId: string): SurfaceRow | null;
  /** Null: its folder was taken back, and nothing works there any more. */
  place(surface: SurfaceRow): Place | null;
  isLooked(surfaceId: string): boolean;
  isPutAway(surface: SurfaceRow): boolean;
  now(): number;
}) {
  const { actions, now } = ports;
  /** What ends each source that works, by its surface and by what it does. */
  const working = new Map<string, Map<string, { of: string; again(): void; end(): void }>>();
  let isClosed = false;

  function begin(place: Place, row: BindingRow): { again(): void; end(): void } {
    const { does } = row;
    const run = () => actions.begin(place, row);
    const nothing = () => {};
    if (does.type === 'command' && does.every !== undefined) {
      const every = does.every * 1000;
      let timer: NodeJS.Timeout | undefined;
      let isOver = false;
      const wait = (time: number) => void (timer = setTimeout(turn, time));
      async function turn() {
        const beganAt = now();
        await run();
        if (!isOver) wait(Math.max(0, beganAt + every - now()));
      }
      wait(row.ran === null ? 0 : Math.min(every, Math.max(0, row.ran.at + every - now())));
      return {
        again: nothing,
        end() {
          isOver = true;
          clearTimeout(timer);
        },
      };
    }
    if (does.type === 'command') {
      if (row.ran === null || now() - row.ran.at >= freshFor) void run();
      return { again: nothing, end: nothing };
    }
    if (does.type === 'file') {
      const file = path.resolve(place.folder, does.path);
      const listener = () => void run();
      // Looked at from time to time, not watched: it also finds a file that is not there yet, or that is replaced by another.
      watchFile(file, { interval: fileEvery }, listener);
      void run();
      return { again: nothing, end: () => unwatchFile(file, listener) };
    }
    void run();
    return { again: () => void run(), end: nothing };
  }

  return {
    /** Begins and ends what has to be, after anything about the surface changed. */
    tend(surfaceId: string): void {
      const surface = ports.surface(surfaceId);
      const its = working.get(surfaceId) ?? new Map();
      const isLooked = ports.isLooked(surfaceId);
      const wanted = new Map<string, BindingRow>();
      const place = surface && surface.closedAt === null && !isClosed ? ports.place(surface) : null;
      if (surface && place) {
        const mayRunAlone = surface.pinned || !ports.isPutAway(surface);
        for (const row of ports.bindings(surfaceId)) {
          const hasClock = row.does.type === 'command' && row.does.every !== undefined;
          if (row.path !== null && row.state !== 'asked' && row.state !== 'refused' && (isLooked || (hasClock && mayRunAlone))) wanted.set(row.id, row);
        }
      }
      for (const [id, one] of its) {
        const row = wanted.get(id);
        if (row && one.of === JSON.stringify(row.does)) continue;
        one.end();
        its.delete(id);
      }
      for (const [id, row] of wanted) if (!its.has(id)) its.set(id, { of: JSON.stringify(row.does), ...begin(place!, row) });
      if (its.size > 0) working.set(surfaceId, its);
      else working.delete(surfaceId);
    },
    /** Goals, chats or Git may be different: those who show them look again. */
    again(): void {
      for (const its of working.values()) for (const one of its.values()) one.again();
    },
    close(): void {
      isClosed = true;
      for (const its of working.values()) for (const one of its.values()) one.end();
      working.clear();
    },
  };
}
