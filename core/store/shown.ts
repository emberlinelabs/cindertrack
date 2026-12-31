import type { ProjectLine } from '../../protocol/wire.ts';
import type { Base } from './open.ts';
import { settingsOf } from './settings.ts';

const offName = 'projects-off';
/** Chats that the person began, not an agent. */
const mine = 'parent_chat_id IS NULL AND (?1 IS NULL OR project_id = ?1)';

/** Which projects stand on the person's list. One that was taken off keeps its row and all that hangs on it. */
export function shownOf(base: Base) {
  const { sql, inOne, tell } = base;
  const settings = settingsOf(base);
  /** Ids with the time they were taken off. */
  const off = () => (settings.get('all', offName) ?? {}) as Record<string, number>;
  const idsIn = (table: 'chats' | 'goals', projectId: string) => sql(`SELECT id FROM ${table} WHERE project_id = ?`).all(projectId).map((row) => row.id as string);

  return {
    /** The projects that were taken off. */
    off: (): string[] => Object.keys(off()),
    /** Lines without those that belong to a project that was taken off. */
    only<Line extends { projectId: string }>(lines: Line[]): Line[] {
      const gone = off();
      return lines.filter((line) => !(line.projectId in gone));
    },
    /** Those on the list. */
    projects(all: ProjectLine[]): ProjectLine[] {
      const gone = off();
      return all.filter(({ id }) => !(id in gone));
    },
    /** Its chats and goals go and come with it. `at` null puts it back. */
    setOff(projectId: string, at: number | null): void {
      inOne(() => {
        const { [projectId]: was, ...others } = off();
        if ((was === undefined) === (at === null)) return;
        settings.set('all', offName, at === null ? others : { ...others, [projectId]: at });
        tell({ projects: [projectId], chats: idsIn('chats', projectId), goals: idsIn('goals', projectId) });
      });
    },
    /** The names of its chats in which an agent is at work or waits for an answer. */
    busyIn(projectId: string): string[] {
      return sql(`SELECT title FROM chats WHERE project_id = ? AND (turn_id IS NOT NULL OR background <> '[]') ORDER BY changed_at DESC`)
        .all(projectId).map((row) => row.title as string);
    },
    /** The agent of the person's last chat. */
    lastAgent(projectId: string | null): string | null {
      return (sql(`SELECT adapter FROM chats WHERE ${mine} ORDER BY changed_at DESC LIMIT 1`).get(projectId)?.adapter as string) ?? null;
    },
    /** Chats that a limit of their provider keeps from going on, and not a Stop, and until when; null when nobody knows. */
    held(now: number): { chatId: string; projectId: string; adapter: string; account?: string; until: number | null }[] {
      return sql(`
        SELECT * FROM (
          SELECT id AS chatId, project_id AS projectId, adapter, options ->> '$.account' AS account,
            coalesce(goes_on_at, (SELECT iif(count(*) = count(value ->> '$.resetsAt'), max(value ->> '$.resetsAt'), NULL) FROM json_each(limits) WHERE value ->> '$.blocked')) AS until,
            goes_on_at IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(limits) WHERE value ->> '$.blocked') AS waits
          FROM chats WHERE archived_at IS NULL AND (goes_on_at IS NOT NULL OR (queue_held = 1 AND limits IS NOT NULL))
        ) WHERE waits AND (until IS NULL OR until > ?) ORDER BY until
      `).all(now).map(({ waits, account, ...chat }) => ({ ...chat, ...(account !== null && { account }) })) as ReturnType<typeof this.held>;
    },
    /** How many chats of its own each project has, and when something last happened in one. */
    chatsByProject(): Map<string, { chats: number; lastAt: number }> {
      const rows = sql('SELECT project_id, count(*) AS chats, max(changed_at) AS last FROM chats WHERE archived_at IS NULL AND parent_chat_id IS NULL GROUP BY project_id').all();
      return new Map(rows.map((row) => [row.project_id as string, { chats: row.chats as number, lastAt: row.last as number }]));
    },
  };
}
