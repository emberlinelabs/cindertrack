import type { Goal, GoalLine, Landing, Proof } from '../../protocol/goals.ts';
import type { Base } from './open.ts';
import { tableOf } from './table.ts';

/** A goal as its row holds it. What may follow what is for `core/goals` to say, not for the store. */
export interface GoalRow extends Pick<GoalLine, 'id' | 'projectId' | 'leadChatId' | 'title' | 'state' | 'round' | 'question' | 'changedAt'> {
  wish: string;
  /** Shares of the plan's week, from 0 to 1. */
  capShare: number | null;
  usedShare: number | null;
  land: Landing;
  folder: string;
  branch: string | null;
  /** The commit it was cut from. */
  base: string | null;
  /** The branch it was cut from; without a worktree of its own the one it works on. Null: none, or no Git. */
  cutFrom: string | null;
  createdAt: number;
  endedAt: number | null;
  /** When a schedule began the round that runs: only what was used since counts for its cap. Left out: since `createdAt`. */
  roundAt?: number | null;
}

export function goalsOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = tableOf<GoalRow>(base, 'goals', {
    id: 'plain',
    projectId: 'plain',
    leadChatId: 'plain',
    title: 'plain',
    wish: 'plain',
    state: 'plain',
    round: 'plain',
    question: 'json',
    capShare: 'plain',
    usedShare: 'plain',
    land: 'json',
    folder: 'plain',
    branch: 'plain',
    base: 'plain',
    cutFrom: 'plain',
    createdAt: 'plain',
    changedAt: 'plain',
    endedAt: 'plain',
    roundAt: 'maybe',
  });
  return {
    add(goal: GoalRow): void {
      inOne(() => {
        table.add(goal);
        tell({ goals: [goal.id] });
      });
    },
    change(id: string, part: Partial<Omit<GoalRow, 'id'>>): boolean {
      return inOne(() => {
        const changed = table.change(id, part);
        if (changed) tell({ goals: [id] });
        return changed;
      });
    },
    get(id: string): GoalRow | null {
      const row = sql('SELECT * FROM goals WHERE id = ?').get(id);
      return row ? table.read(row) : null;
    },
    /** Goals that are not over and that one of these chats works on, the last changed first. */
    openOf(chatIds: string[]): GoalRow[] {
      return sql(`
        SELECT * FROM goals WHERE ended_at IS NULL AND id IN (SELECT goal_id FROM goal_chats WHERE chat_id IN (SELECT value FROM json_each(?)))
        ORDER BY changed_at DESC
      `).all(JSON.stringify(chatIds)).map(table.read);
    },
    /** The last changed first. */
    list(): GoalRow[] {
      return sql('SELECT * FROM goals ORDER BY changed_at DESC').all().map(table.read);
    },
  };
}

export interface GoalChat {
  goalId: string;
  chatId: string;
  round: number;
  role: Goal['turns'][number]['role'];
}

export function goalChatsOf({ sql, inOne, tell }: Base) {
  const read = (rows: Record<string, unknown>[]) =>
    rows.map((row) => ({ goalId: row.goal_id, chatId: row.chat_id, round: row.round, role: row.role }) as GoalChat);
  return {
    add({ goalId, chatId, round, role }: GoalChat): void {
      inOne(() => {
        sql('INSERT INTO goal_chats (goal_id, chat_id, round, role) VALUES (?, ?, ?, ?)').run(goalId, chatId, round, role);
        tell({ goals: [goalId] });
      });
    },
    ofGoal(goalId: string): GoalChat[] {
      return read(sql('SELECT * FROM goal_chats WHERE goal_id = ? ORDER BY round, rowid').all(goalId));
    },
    ofChat(chatId: string): GoalChat[] {
      return read(sql('SELECT * FROM goal_chats WHERE chat_id = ? ORDER BY rowid').all(chatId));
    },
  };
}

export type ProofRow = Proof & { goalId: string };

export function proofsOf(base: Base) {
  const { sql, inOne, tell } = base;
  const table = tableOf<ProofRow>(base, 'proofs', {
    id: 'plain',
    goalId: 'plain',
    round: 'plain',
    kind: 'plain',
    text: 'plain',
    ok: 'bool',
    old: 'bool',
    command: 'maybe',
    value: 'maybe',
    target: 'maybe',
    found: 'maybe',
    fixed: 'maybe',
    pictures: 'json',
    chatId: 'plain',
    at: 'plain',
  });
  return {
    add(proof: ProofRow): void {
      inOne(() => {
        table.add(proof);
        tell({ goals: [proof.goalId] });
      });
    },
    /** Files changed: what was shown so far has to be shown again. */
    makeOld(goalId: string): void {
      inOne(() => {
        if (sql('UPDATE proofs SET old = 1 WHERE goal_id = ? AND old = 0').run(goalId).changes > 0n) tell({ goals: [goalId] });
      });
    },
    ofGoal(goalId: string): ProofRow[] {
      return sql('SELECT * FROM proofs WHERE goal_id = ? ORDER BY at').all(goalId).map((row) => {
        const { pictures, ...proof } = table.read(row);
        return { ...proof, ...(pictures && { pictures }) };
      });
    },
  };
}
