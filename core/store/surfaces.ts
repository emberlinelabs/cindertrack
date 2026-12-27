import type { Binding, SurfaceLine } from '../../protocol/surfaces.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

export interface SurfaceRow extends Omit<SurfaceLine, 'beingMadeIn'> {
  createdAt: number;
}

export interface SurfaceVersion extends Pick<SurfaceLine, 'version' | 'title' | 'kind' | 'madeBy'> {
  surfaceId: string;
  /** What `core/surfaces` made of it; the store does not look inside. */
  body: unknown;
  byChat: string | null;
  at: number;
}

export interface BindingRow extends Omit<Binding, 'state'> {
  surfaceId: string;
  /** Whether it runs is known only to who runs it. */
  state: Exclude<Binding['state'], 'running'>;
  agreedAt: number | null;
}

export interface Deed {
  id: number;
  surfaceId: string;
  /** Whom it is for. */
  chatId: string;
  name: string;
  values: Record<string, unknown>;
  version: number;
}

const mostVersions = 50;

export function surfacesOf(base: Base) {
  const { sql, inOne, tell } = base;
  const surfaces = tableOf<SurfaceRow>(base, 'surfaces', {
    id: 'plain',
    projectId: 'plain',
    chatId: 'plain',
    goalId: 'plain',
    title: 'plain',
    kind: 'plain',
    version: 'plain',
    madeBy: 'plain',
    pinned: 'bool',
    savedAs: 'plain',
    createdAt: 'plain',
    changedAt: 'plain',
    closedAt: 'plain',
  });
  const versions = tableOf<SurfaceVersion>(base, 'surface_versions', {
    surfaceId: 'plain',
    version: 'plain',
    title: 'plain',
    kind: 'plain',
    body: 'json',
    madeBy: 'plain',
    byChat: 'plain',
    at: 'plain',
  });
  const bindings = tableOf<BindingRow & { place: number }>(base, 'surface_bindings', {
    surfaceId: 'plain',
    id: 'plain',
    place: 'plain',
    label: 'plain',
    does: 'json',
    path: 'plain',
    state: 'plain',
    agreedAt: 'plain',
    ran: 'json',
  });
  const idsOf = (rows: Record<string, unknown>[]) => rows.map((row) => row.id as string);
  const deedsOf = (rows: Record<string, unknown>[]): Deed[] =>
    rows.map((row) => ({ ...JSON.parse(row.deed as string), id: row.id, surfaceId: row.surface_id, chatId: row.chat_id }));

  return {
    add(surface: SurfaceRow): void {
      inOne(() => {
        surfaces.add(surface);
        tell({ surfaces: [surface.id] });
      });
    },
    change(id: string, part: Partial<Omit<SurfaceRow, 'id'>>): boolean {
      return inOne(() => {
        const changed = surfaces.change(id, part);
        if (changed) tell({ surfaces: [id] });
        return changed;
      });
    },
    get(id: string): SurfaceRow | null {
      const row = sql('SELECT * FROM surfaces WHERE id = ?').get(id);
      return row ? surfaces.read(row) : null;
    },
    /** All, closed ones too, or those of `ids`; the last changed first. */
    lines(ids?: string[]): SurfaceLine[] {
      const rows = ids
        ? sql('SELECT * FROM surfaces WHERE id IN (SELECT value FROM json_each(?)) ORDER BY changed_at DESC').all(JSON.stringify(ids))
        : sql('SELECT * FROM surfaces ORDER BY changed_at DESC').all();
      return rows.map((row) => {
        const { createdAt: _, ...line } = surfaces.read(row);
        return line;
      });
    },
    idsOfChats: (chatIds: string[]): string[] => idsOf(sql('SELECT id FROM surfaces WHERE chat_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(chatIds))),

    /** The oldest beyond fifty go. */
    addVersion(version: SurfaceVersion): void {
      inOne(() => {
        versions.add(version);
        sql('DELETE FROM surface_versions WHERE surface_id = ? AND version <= ?').run(version.surfaceId, version.version - mostVersions);
      });
    },
    version(surfaceId: string, version: number): SurfaceVersion | null {
      const row = sql('SELECT * FROM surface_versions WHERE surface_id = ? AND version = ?').get(surfaceId, version);
      return row ? versions.read(row) : null;
    },
    /** Without what is in them, the newest first. */
    versions(surfaceId: string): Omit<SurfaceVersion, 'body'>[] {
      return sql(`SELECT surface_id, version, title, kind, 'null' AS body, made_by, by_chat, at FROM surface_versions WHERE surface_id = ? ORDER BY version DESC`)
        .all(surfaceId)
        .map((row) => {
          const { body: _, ...rest } = versions.read(row);
          return rest;
        });
    },

    data(surfaceId: string): { data: Record<string, unknown>; filled: string[] } | null {
      const row = sql('SELECT data, filled FROM surface_data WHERE surface_id = ?').get(surfaceId);
      return row ? { data: JSON.parse(row.data as string), filled: JSON.parse(row.filled as string) } : null;
    },
    /** `data` comes as text, because who keeps it has measured it that way. */
    setData(surfaceId: string, data: string, filled: string[], at: number): void {
      sql('INSERT OR REPLACE INTO surface_data (surface_id, data, filled, at) VALUES (?, ?, ?, ?)').run(surfaceId, data, JSON.stringify(filled), at);
    },

    bindings(surfaceId: string): BindingRow[] {
      return sql('SELECT * FROM surface_bindings WHERE surface_id = ? ORDER BY place').all(surfaceId).map((row) => {
        const { place: _, ...rest } = bindings.read(row);
        return rest;
      });
    },
    /** These instead of all there were. */
    setBindings(surfaceId: string, rows: BindingRow[]): void {
      inOne(() => {
        sql('DELETE FROM surface_bindings WHERE surface_id = ?').run(surfaceId);
        for (const [place, row] of rows.entries()) bindings.add({ ...row, place });
      });
    },
    changeBinding(surfaceId: string, id: string, { state, agreedAt, ran }: Pick<BindingRow, 'state' | 'agreedAt' | 'ran'>): void {
      sql('UPDATE surface_bindings SET state = ?, agreed_at = ?, ran = ? WHERE surface_id = ? AND id = ?').run(state, agreedAt, ran && JSON.stringify(ran), surfaceId, id);
    },
    /** Those with something that may run although nobody looks. */
    withClock: (): string[] =>
      idsOf(sql(`SELECT DISTINCT surface_id AS id FROM surface_bindings JOIN surfaces ON surfaces.id = surface_id WHERE json_extract(does, '$.every') IS NOT NULL AND closed_at IS NULL`).all()),

    addDeed({ surfaceId, chatId, ...deed }: Pick<Deed, 'surfaceId' | 'chatId' | 'name' | 'values' | 'version'>, at: number): void {
      sql('INSERT INTO surface_deeds (surface_id, chat_id, deed, at) VALUES (?, ?, ?, ?)').run(surfaceId, chatId, JSON.stringify(deed), at);
    },
    /** What no agent knows yet, in the order it was done. */
    deeds: (surfaceId: string): Deed[] => deedsOf(sql('SELECT * FROM surface_deeds WHERE surface_id = ? ORDER BY id').all(surfaceId)),
    withDeeds: (): string[] => idsOf(sql('SELECT DISTINCT surface_id AS id FROM surface_deeds').all()),
    /** Its agent knows them now. */
    endDeeds(deeds: Deed[]): void {
      sql('DELETE FROM surface_deeds WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(deeds.map(({ id }) => id)));
    },
  };
}
