import type { Base } from './open.ts';

/** As long as a page may keep an act that nobody answered. */
const keptMs = 30 * 24 * 60 * 60_000;

/** The ids of what people did, so that an act that is sent again after a broken line is known. */
export function actsOf({ sql, inOne }: Base) {
  return {
    isDone: (id: string): boolean => sql('SELECT 1 FROM acts_done WHERE id = ?').get(id) !== undefined,
    /** `about`: the chat, goal or surface, so that it goes with that. */
    done(id: string, about: string | null, at: number): void {
      inOne(() => {
        sql('INSERT OR IGNORE INTO acts_done (id, about, at) VALUES (?, ?, ?)').run(id, about, at);
        sql('DELETE FROM acts_done WHERE at < ?').run(at - keptMs);
      });
    },
  };
}
