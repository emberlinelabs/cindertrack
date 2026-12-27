import type { SQLInputValue } from 'node:sqlite';

import type { Base } from './open.ts';

/** How a field stands in its column. `maybe`: NULL reads as a field that is not there. `sealed`: a text (`seal.ts`), null when its key is lost. */
type Kind = 'plain' | 'json' | 'bool' | 'maybe' | 'sealed';

/** Carries values between the fields of a type (`warmUntil`) and the columns of its table (`warm_until`), and nothing more. */
export function tableOf<T extends object>({ sql, seal }: Base, table: string, kinds: { [Name in keyof Required<T>]: Kind }) {
  const fields = Object.entries<Kind>(kinds).map(([name, kind]) => ({
    name,
    kind,
    column: name.replace(/[A-Z]/g, (sign) => `_${sign.toLowerCase()}`),
  }));

  function given(part: object) {
    const values = part as Record<string, unknown>;
    const set = fields.filter(({ name }) => values[name] !== undefined);
    const bound: Record<string, SQLInputValue> = {};
    for (const { name, kind } of set) {
      const value = values[name];
      if (value === null) bound[name] = null;
      else if (kind === 'json') bound[name] = JSON.stringify(value);
      else if (kind === 'sealed') bound[name] = seal.close(value as string);
      else bound[name] = kind === 'bool' ? Number(value) : (value as SQLInputValue);
    }
    return { set, bound };
  }

  return {
    read(row: object): T {
      const from = row as Record<string, unknown>;
      const value: Record<string, unknown> = {};
      for (const { name, kind, column } of fields) {
        const stored = from[column];
        if (kind === 'maybe' && stored === null) continue;
        if (kind === 'json') value[name] = stored === null ? null : JSON.parse(stored as string);
        else if (kind === 'sealed') value[name] = stored === null ? null : seal.open(stored as string);
        else value[name] = kind === 'bool' ? Boolean(stored) : stored;
      }
      return value as T;
    },
    /** Fields left out take the default of their column. */
    add(value: Partial<T>): void {
      const { set, bound } = given(value);
      const names = set.map(({ column }) => `"${column}"`).join(', ');
      sql(`INSERT INTO ${table} (${names}) VALUES (${set.map(({ name }) => `:${name}`).join(', ')})`).run(bound);
    },
    /** False: there is no such row, or nothing to change. */
    change(id: string, part: Partial<T>): boolean {
      const { set, bound } = given(part);
      if (set.length === 0) return false;
      const sets = set.map(({ name, column }) => `"${column}" = :${name}`).join(', ');
      return sql(`UPDATE ${table} SET ${sets} WHERE id = :itsId`).run({ ...bound, itsId: id }).changes === 1n;
    },
  };
}
