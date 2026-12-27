import type { Binding, SurfaceBody } from '../../protocol/surfaces.ts';
import type { ServerFrame } from '../../protocol/wire.ts';
import { pageAddress, type ticketsOf } from './page.ts';
import { isIn, pointerOf, put, read, type Data } from './pointers.ts';
import { mostPoints, thin } from './thin.ts';

/** At most this often a screen is told what changed on a surface. */
const pause = 50;

/** One client of the live line, as this folder sees it. */
export interface Viewer {
  device: { id: string };
  /** Whether a person has the page before them now. */
  screen: { visible: boolean };
  send(frame: string): void;
}

/** What stands on a surface now. */
export interface Shown {
  /** 0 while its agent still writes it. */
  version: number;
  body: { kind: 'drawing'; parts: unknown } | { kind: 'page'; height?: number; waiting?: string[]; /** Nothing of it can be seen yet. */ isEmpty?: boolean };
  /** Lists that only charts draw from. */
  charts: { path: string; x?: string }[];
}

interface Watched {
  /** Whether each has been told everything, and the way to the page it was given. */
  viewers: Map<Viewer, { isNew: boolean; ticket: string | null }>;
  body: boolean;
  bindings: boolean;
  paths: Set<string>;
  /** Lists the screens have only in part. */
  thinned: Set<string>;
}

export type Screens = ReturnType<typeof screensOf>;

/** Tells whoever watches a surface what changed on it. */
export function screensOf(ports: {
  shown(surfaceId: string): Shown | null;
  data(surfaceId: string): Data;
  bindings(surfaceId: string): Binding[];
  tickets: ReturnType<typeof ticketsOf>;
  /** Somebody begins to look at it, or the last one stops. */
  onLook(surfaceId: string, isLooked: boolean): void;
  onRest(surfaceId: string): void;
}) {
  const { shown, tickets, onLook, onRest } = ports;
  const surfaces = new Map<string, Watched>();
  const looked = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let last = 0;

  const soon = () => void (timer ??= setTimeout(tell, Math.max(0, last + pause - Date.now())));

  function tell(): void {
    timer = undefined;
    last = Date.now();
    for (const [id, its] of surfaces) {
      const isNews = its.body || its.bindings || its.paths.size > 0;
      if (!isNews && ![...its.viewers.values()].some(({ isNew }) => isNew)) continue;
      try {
        tellOf(id, its);
      } catch (error) {
        for (const viewer of its.viewers.values()) viewer.isNew = true;
        console.error(`Surface ${id} could not be read:`, error);
      }
      [its.body, its.bindings] = [false, false];
      its.paths.clear();
    }
  }

  function tellOf(id: string, its: Watched): void {
    const now = shown(id);
    // Not there yet, for whoever watches one that is just being made.
    if (!now) return;
    const isNews = its.body || its.bindings || its.paths.size > 0;
    const { data, changed } = inPoints(id, now, its);
    const bindings = ports.bindings(id);
    const base = { type: 'surface', surfaceId: id, version: now.version } as const;
    // Most frames bring numbers only, and are the same for everybody.
    const same = isNews && !its.body ? write({ ...base, whole: false, ...some(data, changed), ...(its.bindings && { bindings }) }) : null;
    for (const [viewer, place] of its.viewers) {
      if (!place.isNew && !isNews) continue;
      if (!place.isNew && same) {
        viewer.send(same);
        continue;
      }
      const body = bodyFor(id, now, viewer, place);
      viewer.send(
        place.isNew
          ? write({ ...base, whole: true, body, ...some(data, Object.keys(data).map((name) => pointerOf([name]))), bindings })
          : write({ ...base, whole: false, body, ...some(data, changed), ...(its.bindings && { bindings }) }),
      );
      place.isNew = false;
    }
  }

  function bodyFor(surfaceId: string, { version, body }: Shown, viewer: Viewer, place: { ticket: string | null }): SurfaceBody {
    if (body.kind === 'drawing') return body;
    const { isEmpty, ...its } = body;
    tickets.end(place.ticket);
    place.ticket = isEmpty ? null : tickets.give({ surfaceId, version, deviceId: viewer.device.id });
    return { ...its, address: place.ticket === null ? '' : pageAddress + place.ticket };
  }

  /** The data with long lines of a chart thinned, and where a screen has to be told something. A thinned list goes whole, because its places are others. */
  function inPoints(id: string, { charts }: Shown, its: Watched): { data: Data; changed: string[] } {
    let data = ports.data(id);
    const changed = new Set(its.paths);
    for (const { path, x } of charts) {
      const rows = read(data, path);
      const isLong = Array.isArray(rows) && rows.length > mostPoints;
      const isTouched = [...changed].some((one) => isIn(one, path) || isIn(path, one));
      if (isLong) data = put(data, path, thin(rows, x)).data;
      if ((isLong && isTouched) || isLong !== its.thinned.has(path)) changed.add(path);
      if (isLong) its.thinned.add(path);
      else its.thinned.delete(path);
    }
    // What lies in a place that is told anyway needs no word of its own.
    return { data, changed: [...changed].filter((one) => ![...changed].some((other) => other !== one && isIn(one, other))) };
  }

  const some = (data: Data, paths: string[]) => (paths.length === 0 ? {} : { set: Object.fromEntries(paths.map((path) => [path, read(data, path) ?? null])) });

  function lookAgain(surfaceId: string): void {
    const isLooked = [...(surfaces.get(surfaceId)?.viewers.keys() ?? [])].some(({ screen }) => screen.visible);
    if (isLooked === looked.has(surfaceId)) return;
    if (isLooked) looked.add(surfaceId);
    else looked.delete(surfaceId);
    onLook(surfaceId, isLooked);
  }

  function unwatch(viewer: Viewer, surfaceId: string): void {
    const its = surfaces.get(surfaceId);
    const place = its?.viewers.get(viewer);
    if (!its || !place) return;
    tickets.end(place.ticket);
    its.viewers.delete(viewer);
    if (its.viewers.size === 0) surfaces.delete(surfaceId);
    lookAgain(surfaceId);
    if (its.viewers.size === 0) onRest(surfaceId);
  }

  return {
    watch(viewer: Viewer, surfaceId: string, on: boolean): void {
      if (!on) return unwatch(viewer, surfaceId);
      const its = surfaces.get(surfaceId) ?? { viewers: new Map(), body: false, bindings: false, paths: new Set(), thinned: new Set() };
      surfaces.set(surfaceId, its);
      its.viewers.set(viewer, { isNew: true, ticket: its.viewers.get(viewer)?.ticket ?? null });
      lookAgain(surfaceId);
      soon();
    },
    /** The page went to the back or came to the front. */
    look(viewer: Viewer): void {
      for (const [id, { viewers }] of [...surfaces]) if (viewers.has(viewer)) lookAgain(id);
    },
    leave(viewer: Viewer): void {
      for (const id of [...surfaces.keys()]) unwatch(viewer, id);
    },
    isWatched: (surfaceId: string) => surfaces.has(surfaceId),
    isLooked: (surfaceId: string) => looked.has(surfaceId),
    /** Something is different on it. */
    note(surfaceId: string, { body = false, bindings = false, paths = [] }: { body?: boolean; bindings?: boolean; paths?: string[] }): void {
      const its = surfaces.get(surfaceId);
      if (!its) return;
      its.body ||= body;
      its.bindings ||= bindings;
      for (const path of paths) its.paths.add(path);
      soon();
    },
    /** Lines go down after this, and must find nothing here any more. */
    close(): void {
      clearTimeout(timer);
      surfaces.clear();
    },
  };
}

const write = (frame: ServerFrame) => JSON.stringify(frame);
