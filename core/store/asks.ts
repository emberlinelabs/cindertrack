import type { Answer, Ask } from '../../protocol/events.ts';
import { workOn } from './fold.ts';
import type { Base } from './open.ts';

export interface AskRow {
  chatId: string;
  askId: string;
  ask: Ask;
  state: 'open' | 'answered' | 'gone';
  answer: Answer | null;
  /** Who answered, null when it was not over this app. */
  by: string | null;
  askedAt: number;
  answeredAt: number | null;
}

/** A question whose answer made a rule that still holds. */
export interface RuleRow {
  chatId: string;
  askId: string;
  adapter: string;
  projectId: string;
  folder: string;
  allows: boolean;
  lasts: Exclude<Choice['lasts'], 'once'>;
  rule: string;
  /** The choice that was taken. */
  choiceId: string;
  at: number;
}
type Choice = Extract<Ask, { kind: 'permission' }>['choices'][number];

function toAsk(row: Record<string, unknown>): AskRow {
  return {
    chatId: row.chat_id,
    askId: row.ask_id,
    ask: JSON.parse(row.ask as string),
    state: row.state,
    answer: row.answer === null ? null : JSON.parse(row.answer as string),
    by: row.answered_by,
    askedAt: row.asked_at,
    answeredAt: row.answered_at,
  } as AskRow;
}

/** The questions of agents. Folding makes them and says when they are over (`fold.ts`). */
export function asksOf(base: Base) {
  const { sql, inOne } = base;

  function get(chatId: string, askId: string): AskRow | null {
    const row = sql('SELECT * FROM asks WHERE chat_id = ? AND ask_id = ?').get(chatId, askId);
    return row ? toAsk(row) : null;
  }

  return {
    get,
    /** Every one of a chat, also those that were answered long ago. */
    ofChat: (chatId: string): AskRow[] => sql('SELECT * FROM asks WHERE chat_id = ? ORDER BY asked_at').all(chatId).map(toAsk),
    /** Of all chats, the longest waiting first. */
    listOpen(): AskRow[] {
      return sql(`SELECT * FROM asks WHERE delivered = 0 AND state = 'open' ORDER BY asked_at`).all().map(toAsk);
    },
    /** The last answer to a permission for exactly this command in this chat, unless it was taken back; null: it was never answered. `folder`: where it was to run. */
    lastOnCommand(chatId: string, command: string): { allows: boolean; folder?: string } | null {
      const row = sql(`
        SELECT * FROM asks WHERE chat_id = ? AND state = 'answered' AND undone_at IS NULL
          AND ask ->> '$.kind' = 'permission' AND ask ->> '$.act.kind' = 'run' AND ask ->> '$.act.command' = ? ORDER BY answered_at DESC, rowid DESC LIMIT 1
      `).get(chatId, command);
      const { ask, answer } = row ? toAsk(row) : { ask: null, answer: null };
      if (ask?.kind !== 'permission' || ask.act.kind !== 'run' || answer?.kind !== 'choice') return null;
      const allows = ask.choices.some(({ id, allows }) => id === answer.choiceId && allows);
      return { allows, ...(ask.act.folder !== undefined && { folder: ask.act.folder }) };
    },
    /** What answers allowed or forbade from then on and nobody took back, newest first. */
    rules(): RuleRow[] {
      const rows = sql(`
        SELECT asks.*, chats.adapter, chats.project_id, chats.folder FROM asks JOIN chats ON chats.id = asks.chat_id
        WHERE asks.state = 'answered' AND asks.undone_at IS NULL AND json_extract(asks.answer, '$.kind') = 'choice' ORDER BY asks.answered_at DESC
      `).all();
      return rows.flatMap((row): RuleRow[] => {
        const { chatId, askId, ask, answer, answeredAt } = toAsk(row);
        const choice = ask.kind === 'permission' && answer?.kind === 'choice' ? ask.choices.find(({ id }) => id === answer.choiceId) : undefined;
        if (!choice || choice.lasts === 'once') return [];
        const { id: choiceId, allows, lasts, rule = '' } = choice;
        return [{ chatId, askId, adapter: row.adapter as string, projectId: row.project_id as string, folder: row.folder as string, allows, lasts, rule, choiceId, at: answeredAt! }];
      });
    },
    /** A question of the core itself. Its id begins with `app:`: it goes to no agent, and stays open when the runner goes. */
    put(chatId: string, askId: string, ask: Ask, at: number): void {
      inOne(() => {
        const work = workOn(base, chatId);
        work.nextEvent();
        work.ask(askId, ask, at);
        work.finish();
      });
    },
    /** Nobody has to answer this any more. */
    close(chatId: string, askId: string, at: number): void {
      inOne(() => {
        const work = workOn(base, chatId);
        work.closeAsk(askId, null, null, at);
        work.finish();
        sql('UPDATE asks SET delivered = 1 WHERE chat_id = ? AND ask_id = ?').run(chatId, askId);
      });
    },
    undo(chatId: string, askId: string, at: number): void {
      inOne(() => {
        const work = workOn(base, chatId);
        work.undoAsk(askId, at);
        work.finish();
      });
    },
    /** Answered, but the agent has not said yet that it knows. */
    toDeliver(chatId: string): AskRow[] {
      return sql(`SELECT * FROM asks WHERE chat_id = ? AND delivered = 0 AND state = 'answered' ORDER BY asked_at`).all(chatId).map(toAsk);
    },
    /** The agent did not take the answer and still waits. */
    reopen(chatId: string, askId: string): void {
      inOne(() => {
        sql(`UPDATE asks SET state = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE chat_id = ? AND ask_id = ? AND delivered = 0`).run(chatId, askId);
        const work = workOn(base, chatId);
        work.reopenAsk(askId);
        work.finish();
      });
    },
    /** The agent waits for no answer to this any more. */
    settle(chatId: string, askId: string): void {
      sql('UPDATE asks SET delivered = 1 WHERE chat_id = ? AND ask_id = ?').run(chatId, askId);
    },
    /** Writes the answer down if it is the first. `ask` is the question as it stands then: who answered and what; null if there is none. */
    answer(chatId: string, askId: string, answer: Answer, by: string, at: number): { first: boolean; ask: AskRow | null } {
      return inOne(() => {
        const first = get(chatId, askId)?.state === 'open';
        if (first) {
          const work = workOn(base, chatId);
          work.closeAsk(askId, answer, by, at);
          work.finish();
        }
        return { first, ask: get(chatId, askId) };
      });
    },
  };
}
