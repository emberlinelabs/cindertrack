import path from 'node:path';

import type { Base } from './open.ts';

export function spaceOf({ sql }: Base, shrink: () => Promise<void>) {
  return {
    /** Of the rows of one chat: one at a time, for a whole look at the table would hold the core up. */
    ofChat: (chatId: string): number => Number(sql('SELECT coalesce(sum(octet_length(body)), 0) AS bytes FROM items WHERE chat_id = ?').get(chatId)!.bytes),
    /**
     * Those of these whose folder among the files is named in any row of any table, such as a chat that was branched off one that is deleted. Every table
     * is asked, so that one that is new tomorrow is asked too. shortcut: it reads all of the file, about a second for each GB; only for chats that are deleted.
     */
    filesNamed(ids: string[]): Set<string> {
      const found = new Set<string>();
      if (ids.length === 0) return found;
      const columns = sql(`
        SELECT one.name AS "table", its.name AS "column" FROM pragma_table_list AS one, pragma_table_info(one.name) AS its
        WHERE one.schema = 'main' AND one.type = 'table' AND one.name NOT LIKE 'sqlite_%' AND its.type = 'TEXT'
      `).all() as { table: string; column: string }[];
      for (const [table, its] of Map.groupBy(columns, (one) => one.table)) {
        const named = its.map(({ column }) => `instr("${column}", ?)`).join(' OR ');
        for (const id of ids) {
          if (found.has(id)) continue;
          const place = `files${path.sep}${id}`;
          // Within JSON it is written another way on Windows.
          const isNamed = [...new Set([place, JSON.stringify(place).slice(1, -1)])].some((text) => sql(`SELECT 1 FROM "${table}" WHERE ${named} LIMIT 1`).get(...its.map(() => text)));
          if (isNamed) found.add(id);
        }
      }
      return found;
    },
    /** Gives back to the disk what deleted rows have left, in steps between which the core does all else. Only a file of an older CinderTrack holds it up, once, a second for each 100 MB. */
    shrink,
  };
}
