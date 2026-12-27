import type { AgentOptions } from '../../protocol/commands.ts';
import type { Landing, Level } from '../../protocol/goals.ts';
import type { ItemOf } from '../../protocol/items.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** With it a program outside begins goals, in these places and up to these limits. */
export interface ApiKey {
  id: string;
  name: string;
  /** Never the key itself. */
  keyHash: string;
  /** Ids. */
  projects: string[];
  /** On GitHub, as `owner/name` in small letters. */
  repositories: string[];
  /** The share of a plan's week that all its goals of seven days may use together; null: no limit. */
  budget: number | null;
  /** So long a question may wait before its goal is stopped. */
  waitMinutes: number;
  /** Its agents may skip permissions. */
  free: boolean;
  /** Its goals may push also where the project does not. */
  push: boolean;
  endsAt: number | null;
  createdAt: number;
  usedAt: number | null;
}

/** What a goal was asked for with, all checked: enough to begin it, also by the next core. */
export interface ApiOrder {
  /** What came over the line, to tell a repeated call from another one. */
  sent: unknown;
  wish: string;
  /** The project, or a repository that has to be fetched first. */
  place: { projectId: string } | { repository: string };
  adapter: string;
  options: AgentOptions;
  level: Level | null;
  /** The one it is cut from, by its short name. */
  branch?: string;
  /** It lands so by itself once it is ready; null: it waits to be told. */
  land: Landing['how'] | null;
}

export interface ApiGoal {
  /** The id of the goal, given before there is one. */
  id: string;
  keyId: string;
  chatId: string;
  /** What a second call of the same wish is known by. */
  repeatKey: string | null;
  wanted: ApiOrder;
  /** `coming`: there is no goal yet. `failed`: there will be none, and `why` says why. */
  state: 'coming' | 'begun' | 'failed';
  /** Why it was stopped without anybody dropping it. */
  why: string | null;
  /** The cap we gave the goal last: another one is the person's word. */
  cap: number | null;
  /** The last message a client of AG-UI said in it. */
  said: string | null;
  at: number;
}

export interface ApiEvent {
  id: number;
  body: string;
}

/** Keys for programs outside, the goals they began, and what these were told of them. */
export function apiOf(base: Base) {
  const { sql, inOne } = base;
  const keys = tableOf<ApiKey>(base, 'api_keys', {
    id: 'plain', name: 'plain', keyHash: 'plain', projects: 'json', repositories: 'json', budget: 'plain', waitMinutes: 'plain', free: 'bool', push: 'bool', endsAt: 'plain', createdAt: 'plain', usedAt: 'plain',
  });
  const goals = tableOf<ApiGoal>(base, 'api_goals', {
    id: 'plain', keyId: 'plain', chatId: 'plain', repeatKey: 'plain', wanted: 'json', state: 'plain', why: 'plain', cap: 'plain', said: 'plain', at: 'plain',
  });
  const readGoal = (row: object | undefined): ApiGoal | null => (row ? goals.read(row) : null);

  return {
    /** Of a chat's own agent, and as it stands now. */
    lastTurn(chatId: string): { itemId: string; body: ItemOf<'turn'>['body'] } | null {
      const row = sql(`SELECT item_id, body FROM items WHERE chat_id = ?1 AND epoch = (SELECT epoch FROM chats WHERE id = ?1) AND kind = 'turn' ORDER BY first_seq DESC LIMIT 1`).get(chatId);
      return row ? { itemId: row.item_id as string, body: JSON.parse(row.body as string) } : null;
    },
    keys: {
      add: keys.add,
      change: (id: string, part: Partial<ApiKey>): boolean => keys.change(id, part),
      list: (): ApiKey[] => sql('SELECT * FROM api_keys ORDER BY created_at').all().map(keys.read),
      remove: (id: string): boolean => sql('DELETE FROM api_keys WHERE id = ?').run(id).changes === 1n,
    },
    goals: {
      /** False: this key has said this already. */
      add(goal: ApiGoal): boolean {
        return inOne(() => {
          if (goal.repeatKey !== null && this.ofRepeat(goal.keyId, goal.repeatKey)) return false;
          goals.add(goal);
          return true;
        });
      },
      change: (goalId: string, part: Partial<ApiGoal>): boolean => goals.change(goalId, part),
      remove(goalId: string): void {
        inOne(() => {
          sql('DELETE FROM api_goals WHERE id = ?').run(goalId);
          sql('DELETE FROM api_events WHERE goal_id = ?').run(goalId);
        });
      },
      get: (goalId: string): ApiGoal | null => readGoal(sql('SELECT * FROM api_goals WHERE id = ?').get(goalId)),
      ofChat: (chatId: string): ApiGoal | null => readGoal(sql('SELECT * FROM api_goals WHERE chat_id = ?').get(chatId)),
      ofRepeat: (keyId: string, repeatKey: string): ApiGoal | null => readGoal(sql('SELECT * FROM api_goals WHERE key_id = ? AND repeat_key = ?').get(keyId, repeatKey)),
      ofKey: (keyId: string): ApiGoal[] => sql('SELECT * FROM api_goals WHERE key_id = ? ORDER BY at').all(keyId).map((row) => goals.read(row)),
      /** Those that something can still happen to. */
      open: (): ApiGoal[] =>
        sql(`SELECT a.* FROM api_goals a LEFT JOIN goals g ON g.id = a.id WHERE a.state = 'coming' OR (a.state = 'begun' AND g.ended_at IS NULL)`).all().map((row) => goals.read(row)),
    },
    events: {
      add(goalId: string, body: string, at: number): void {
        sql('INSERT INTO api_events (goal_id, id, body, at) SELECT ?1, coalesce(max(id), 0) + 1, ?2, ?3 FROM api_events WHERE goal_id = ?1').run(goalId, body, at);
      },
      after: (goalId: string, id: number): ApiEvent[] => sql('SELECT id, body FROM api_events WHERE goal_id = ? AND id > ? ORDER BY id').all(goalId, id) as unknown as ApiEvent[],
      last: (goalId: string): ApiEvent | null => (sql('SELECT id, body FROM api_events WHERE goal_id = ? ORDER BY id DESC LIMIT 1').get(goalId) as unknown as ApiEvent) ?? null,
    },
  };
}
