import type { Binding, SurfaceBody } from '../../protocol/surfaces.ts';
import type { Action, ClientFrame, ServerFrame } from '../../protocol/wire.ts';
import { put, read, touch } from './pointers.ts';

/** What stands on a surface now. Another object as soon as anything on it is different; `data` keeps the parts that are not. */
export interface SurfaceNow {
  version: number;
  body: SurfaceBody;
  data: unknown;
  bindings: Binding[];
}

interface Kept {
  now: SurfaceNow | null;
  /** The data as the core has it. */
  told: unknown;
  /** What was typed or moved here and has not come back yet. It counts more than what the core says of the place. */
  typed: Map<string, { value: unknown; isSent: boolean }>;
  watchers: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** What was typed and could not be kept. */
  trouble: string | null;
}

/** A person who types or drags is told to the core this often. */
const pause = 200;

export type SurfaceStore = ReturnType<typeof createSurfaces>;

export function createSurfaces({ send, act }: { send(frame: ClientFrame): void; act(action: Action): Promise<void> }) {
  const kept = new Map<string, Kept>();
  const listeners = new Set<() => void>();
  const publish = () => { for (const listener of listeners) listener(); };

  function show(its: Kept, part: Partial<SurfaceNow> = {}): void {
    if (!its.now && !part.body) return;
    const data = [...its.typed].reduce((all, [path, { value }]) => put(all, path, value), its.told);
    its.now = { bindings: [], version: 0, ...its.now, ...part, data } as SurfaceNow;
    publish();
  }

  function flush(surfaceId: string): Promise<void> {
    const its = kept.get(surfaceId);
    clearTimeout(its?.timer);
    if (!its) return Promise.resolve();
    its.timer = undefined;
    const waiting = [...its.typed].filter(([, one]) => !one.isSent);
    if (waiting.length === 0) return Promise.resolve();
    return act({ type: 'surface-fill', surfaceId, set: Object.fromEntries(waiting.map(([path, { value }]) => [path, value])) }).then(
      () => {
        its.trouble = null;
        for (const [, one] of waiting) one.isSent = true;
        // What the core had already is not told again.
        for (const [path, one] of waiting) if (its.typed.get(path) === one && Object.is(read(its.told, path), one.value)) its.typed.delete(path);
      },
      (error: { code?: string; message: string }) => {
        // Without a line it waits for the next one.
        if (['away', 'cut-off', 'signed-out'].includes(error.code!)) return;
        for (const [path, one] of waiting) if (its.typed.get(path) === one) its.typed.delete(path);
        its.trouble = error.message;
        show(its);
      },
    ).then(() => letGo(surfaceId));
  }

  /** Nobody looks at it any more. What was typed and has not got there keeps it, and goes with the next line. */
  function letGo(surfaceId: string): void {
    const its = kept.get(surfaceId);
    if (!its || its.watchers > 0 || [...its.typed.values()].some(({ isSent }) => !isSent)) return;
    kept.delete(surfaceId);
    send({ type: 'watch-surface', surfaceId, on: false });
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    now: (surfaceId: string): SurfaceNow | null => kept.get(surfaceId)?.now ?? null,
    trouble: (surfaceId: string): string | null => kept.get(surfaceId)?.trouble ?? null,

    hear({ surfaceId, whole, version, body, set = {}, bindings }: Extract<ServerFrame, { type: 'surface' }>): void {
      const its = kept.get(surfaceId);
      if (!its) return;
      if (whole) its.told = {};
      const places = Object.keys(set);
      for (const place of places) its.told = put(its.told, place, set[place]);
      // Sent before this frame was written, so the frame has it, or what came after it from somewhere else.
      for (const [path, { isSent }] of [...its.typed]) if (isSent && (whole || places.some((place) => touch(place, path)))) its.typed.delete(path);
      show(its, { version, ...(body && { body }), ...(bindings && { bindings }) });
      if (whole) void flush(surfaceId);
    },
    again: (): ClientFrame[] => [...kept.keys()].map((surfaceId) => ({ type: 'watch-surface', surfaceId, on: true })),
    /** It is in no list any more, such as one its agent did not write to its end. */
    forget(surfaceId: string): void {
      const its = kept.get(surfaceId);
      if (!its?.now) return;
      Object.assign(its, { now: null, told: {}, typed: new Map(), trouble: null });
      letGo(surfaceId);
      publish();
    },
    clear(): void {
      for (const [surfaceId, its] of [...kept]) {
        Object.assign(its, { now: null, told: {}, typed: new Map(), trouble: null });
        letGo(surfaceId);
      }
      publish();
    },

    /** Gives back what ends it. */
    watch(surfaceId: string): () => void {
      const its = kept.get(surfaceId) ?? { now: null, told: {}, typed: new Map(), watchers: 0, timer: undefined, trouble: null };
      kept.set(surfaceId, its);
      if (its.watchers++ === 0) send({ type: 'watch-surface', surfaceId, on: true });
      return () => {
        if (--its.watchers > 0) return;
        void flush(surfaceId);
        letGo(surfaceId);
      };
    },

    /** Something was typed, chosen or moved: seen here at once, on other devices in a moment. */
    fill(surfaceId: string, path: string, value: unknown): void {
      const its = kept.get(surfaceId);
      if (!its || Object.is(read(its.now?.data, path), value)) return;
      its.typed.set(path, { value, isSent: false });
      show(its);
      its.timer ??= setTimeout(() => void flush(surfaceId), pause);
    },
    /** Something was pressed or sent, for the agent. What was typed goes first. */
    tell(surfaceId: string, name: string, values: Record<string, unknown>): Promise<void> {
      void flush(surfaceId);
      return act({ type: 'surface-tell', surfaceId, version: kept.get(surfaceId)?.now?.version ?? 0, name, values });
    },
  };
}
