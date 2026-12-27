import type { OwnRule } from '../../protocol/services.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** What the person wrote down once for all agents (`permissions/judge.ts`). `projectId` null: in every project. */
export function rulesOf(base: Base) {
  const { sql } = base;
  const table = tableOf<OwnRule>(base, 'rules', { id: 'plain', projectId: 'plain', of: 'plain', text: 'plain', how: 'plain', at: 'plain' });
  return {
    add: (rule: OwnRule): void => table.add(rule),
    /** The last one first. */
    list: (): OwnRule[] => sql('SELECT * FROM rules ORDER BY at DESC, rowid DESC').all().map(table.read),
    remove: (id: string): boolean => sql('DELETE FROM rules WHERE id = ?').run(id).changes === 1n,
  };
}
