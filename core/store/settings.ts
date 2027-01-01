import type { AgentEvent } from '../../protocol/events.ts';
import type { Base } from './open.ts';

/** `scope` is `all` or the id of a project. Whoever reads a value checks it: an older version may have written it. */
export function settingsOf({ sql }: Base) {
  return {
    /** Null: not set in this scope. */
    get(scope: string, name: string): unknown {
      const row = sql('SELECT value FROM settings WHERE scope = ? AND name = ?').get(scope, name);
      return row ? JSON.parse(row.value as string) : null;
    },
    /** In every scope that has it. */
    ofName: (name: string): { scope: string; value: unknown }[] => sql('SELECT scope, value FROM settings WHERE name = ?').all(name).map((row) => ({ scope: row.scope as string, value: JSON.parse(row.value as string) })),
    /** Null takes it away, so that a project follows `all` again. */
    set(scope: string, name: string, value: unknown): void {
      if (value === null) sql('DELETE FROM settings WHERE scope = ? AND name = ?').run(scope, name);
      else sql('INSERT OR REPLACE INTO settings (scope, name, value) VALUES (?, ?, ?)').run(scope, name, JSON.stringify(value));
    },
  };
}

type Limit = Extract<AgentEvent, { type: 'limits' }>['limits'][number];
export interface PlanReading extends Limit {
  at: number;
}

/** What the providers said of their meters, and when. */
export function planReadingsOf({ sql, inOne }: Base) {
  const read = (rows: Record<string, unknown>[]) =>
    rows.map((row) => ({ id: row.meter, share: row.share, resetsAt: row.resets_at, blocked: row.blocked === 1, at: row.at }) as PlanReading);
  return {
    add(adapter: string, limits: Limit[], at: number): void {
      inOne(() => {
        for (const { id, share, resetsAt, blocked } of limits) {
          sql('INSERT OR REPLACE INTO plan_readings (adapter, meter, at, share, resets_at, blocked) VALUES (?, ?, ?, ?, ?, ?)').run(
            adapter, id, at, share, resetsAt, Number(blocked),
          );
        }
      });
    },
    /** What was said of one meter since then is forgotten. */
    forget(adapter: string, meter: string, since: number): void {
      sql('DELETE FROM plan_readings WHERE adapter = ? AND meter = ? AND at >= ?').run(adapter, meter, since);
    },
    /** The last word on each meter. Beside max() SQLite gives the other columns of the same row. */
    newest(adapter: string): PlanReading[] {
      return read(sql('SELECT meter, share, resets_at, blocked, max(at) AS at FROM plan_readings WHERE adapter = ? GROUP BY meter').all(adapter));
    },
    /** The last word on each of its weeks, the oldest first. Within an hour it is one and the same end, which wavers by seconds. */
    windows(adapter: string, meter: string): { share: number; resetsAt: number; at: number }[] {
      return sql(`
        SELECT share, resets_at AS resetsAt, max(at) AS at FROM plan_readings WHERE adapter = ? AND meter = ? AND resets_at IS NOT NULL AND share > 0
        GROUP BY CAST(resets_at / 3600000 + 0.5 AS INTEGER) ORDER BY resets_at
      `).all(adapter, meter) as unknown as { share: number; resetsAt: number; at: number }[];
    },
    /** All that was said of one meter since then, the oldest first. */
    of(adapter: string, meter: string, since: number): PlanReading[] {
      return read(sql('SELECT * FROM plan_readings WHERE adapter = ? AND meter = ? AND at >= ? ORDER BY at').all(adapter, meter, since));
    },
    since(adapter: string, at: number): PlanReading[] {
      return read(sql('SELECT * FROM plan_readings WHERE adapter = ? AND at >= ? ORDER BY at').all(adapter, at));
    },
  };
}
