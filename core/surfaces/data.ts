import { Refused } from '../goals/states.ts';
import type { Store } from '../store/open.ts';
import { isIn, put, read, type Data } from './pointers.ts';

export const mostBytes = 5 * 1024 * 1024;
/** Up to this size it is written with every change, above it once a second. */
const small = 256 * 1024;
const mostFilled = 1000;

interface Holding {
  data: Data;
  /** Where a person typed. */
  filled: string[];
}

export type SurfaceData = ReturnType<typeof dataOn>;

/** The data of all surfaces. What somebody looks at stays in memory, because it may change a hundred times a second. */
export function dataOn(ports: { store: Store; now(): number; isWatched(surfaceId: string): boolean }) {
  const { store, now, isWatched } = ports;
  /** `size` never says less than there is. */
  const held = new Map<string, Holding & { size: number; timer: NodeJS.Timeout | null }>();

  const get = (id: string): Holding => held.get(id) ?? store.surfaces.data(id) ?? { data: {}, filled: [] };

  function write(id: string, text = JSON.stringify(held.get(id)!.data)): void {
    const its = held.get(id)!;
    clearTimeout(its.timer ?? undefined);
    its.timer = null;
    its.size = text.length;
    store.surfaces.setData(id, text, its.filled, now());
    if (!isWatched(id)) held.delete(id);
  }

  function keep(id: string, next: Holding, added: number): void {
    let size = (held.get(id)?.size ?? JSON.stringify(get(id).data).length) + added;
    let text;
    if (size <= small || size > mostBytes) {
      text = JSON.stringify(next.data);
      size = text.length;
    }
    if (size > mostBytes) throw new Refused('surface-size', `The data of a surface can be ${mostBytes / 1024 / 1024} MB at most. Take away what is no longer shown, or show less.`);
    const timer = held.get(id)?.timer ?? null;
    held.set(id, { ...next, size, timer });
    if (text !== undefined) return write(id, text);
    held.get(id)!.timer ??= setTimeout(() => {
      try {
        write(id);
      } catch (error) {
        console.error(`The data of surface ${id} could not be written:`, error);
      }
    }, 1000);
  }

  return {
    get: (id: string): Data => get(id).data,

    /** What an agent or a source says. Fields a person typed in stay as they are: `kept` names those that would have changed. */
    set(id: string, set: Iterable<[string, unknown]>): { changed: string[]; kept: string[] } {
      const before = get(id);
      let { data } = before;
      let typed = new Map(before.filled.map((path) => [path, read(data, path)]));
      const changed: string[] = [];
      let added = 0;
      for (const [path, value] of set) {
        const step = put(data, path, value);
        data = step.data;
        added += path.length + (JSON.stringify(value)?.length ?? 0);
        if (step.at !== null) changed.push(step.at);
        if (step.cut !== undefined) typed = moveUp(typed, step.at!, step.cut);
      }
      const kept: string[] = [];
      for (const [path, value] of typed) {
        if (value === undefined || value === null || read(data, path) === value) continue;
        try {
          ({ data } = put(data, path, value));
          kept.push(path);
          changed.push(path);
        } catch {
          // There is a list now where the field was.
          typed.delete(path);
        }
      }
      if (changed.length > 0) keep(id, { data, filled: [...typed.keys()] }, added);
      return { changed, kept };
    },

    /** What a person typed, chose or moved. */
    fill(id: string, set: [string, unknown][]): string[] {
      let { data, filled } = get(id);
      const changed: string[] = [];
      for (const [path, value] of set) {
        const { data: next, at } = put(data, path, value);
        data = next;
        if (at === null) continue;
        changed.push(at);
        filled = filled.filter((one) => !isIn(one, at));
        if (value !== null) filled.push(at);
      }
      if (changed.length > 0) keep(id, { data, filled: filled.slice(-mostFilled) }, JSON.stringify(set).length);
      return changed;
    },

    /** Its agent has these now, so it may change them again. They go by their place, without the first stroke. */
    release(id: string, names: string[]): void {
      const { data, filled } = get(id);
      const left = filled.filter((path) => !names.some((name) => `/${name.replace(/^\//, '')}` === path));
      if (left.length < filled.length) keep(id, { data, filled: left }, 0);
    },
    filled: (id: string) => get(id).filled,

    /** After a write that failed as a whole: what is in the store counts. */
    forget(id: string): void {
      clearTimeout(held.get(id)?.timer ?? undefined);
      held.delete(id);
    },
    /** Writes what waits to be written: a new version and its data stand or fall together. */
    flush(id: string): void {
      if (held.get(id)?.timer) write(id);
    },
    /** Nobody looks any more. */
    rest(id: string): void {
      if (held.get(id)?.timer) write(id);
      else held.delete(id);
    },
    close(): void {
      for (const [id, { timer }] of [...held]) if (timer) write(id);
    },
  };
}

/** An entry left the list: what was typed in the ones behind it stands one place further up. */
function moveUp(typed: Map<string, unknown>, list: string, cut: number): Map<string, unknown> {
  const moved = new Map<string, unknown>();
  for (const [path, value] of typed) {
    if (path === list || !isIn(path, list)) {
      moved.set(path, value);
      continue;
    }
    const [index, ...rest] = path.slice(list.length + 1).split('/');
    if (Number(index) !== cut) moved.set([list, Number(index) > cut ? Number(index) - 1 : index, ...rest].join('/'), value);
  }
  return moved;
}
