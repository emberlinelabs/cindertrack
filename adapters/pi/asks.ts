import type { Act, AgentEvent, Answer, Ask } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { withoutShown } from '../planned.ts';
import type { Course } from './events.ts';
import { trouble } from './link.ts';
import type { JsonRecord } from './wire.ts';

/** Pi's dialogs as questions, and a person's answers as Pi wants them. */

export const permissionAsk = (act: Act, input: unknown, reason?: string): Ask => ({
  kind: 'permission', act, ...(reason && { reason }),
  fields: Object.entries(withoutShown(act, (input && typeof input === 'object' ? input : { input }) as Record<string, unknown>, ['content', 'edits'])).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value) ?? '' })),
  choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }],
});

/** A dialog of an extension; null: it wants no answer. */
export function dialogAsk(request: Record<string, any>): Ask | null {
  const text = [request.title, request.message, request.placeholder, request.prefill].filter(Boolean).join('\n\n');
  const question = (options: string[], free: boolean): Ask => ({
    kind: 'question', questions: [{ id: 'dialog', text, options: options.map((label, index) => ({ id: String(index), label })), many: false, free }],
  });
  if (request.method === 'select') return question((request.options ?? []).map(String), false);
  if (request.method === 'confirm') return question(['Yes', 'No'], false);
  return request.method === 'input' || request.method === 'editor' ? question([], true) : null;
}

/** What Pi is told. An answer that does not fit the question is a no. */
export function reply(request: Record<string, any>, answer: Answer | null): JsonRecord {
  const base = { type: 'extension_ui_response', id: request.id };
  const given = answer?.kind === 'replies' ? answer.replies.dialog : undefined;
  if (!given) return { ...base, cancelled: true };
  if (request.method === 'confirm') return { ...base, confirmed: given.options[0] === '0' };
  const value = request.method === 'select' ? request.options?.[Number(given.options[0])] : given.text;
  return typeof value === 'string' ? { ...base, value } : { ...base, cancelled: true };
}

/** The questions that stand open, each with what is done with its answer; null: nobody gives one any more. */
export function createDialogs(course: Course, tell: (event: AgentEvent) => void) {
  const open = new Map<string, (answer: Answer | null) => void>();
  const close = (askId: string, answer: Answer | null) => {
    open.delete(askId);
    course.asks.delete(askId);
    tell({ type: 'ask-over', askId, answer });
  };
  return {
    ask(ask: Ask, answered: (answer: Answer | null) => void, itemId?: string): string {
      const askId = newId();
      course.asks.add(askId);
      open.set(askId, answered);
      tell({ type: 'ask', askId, ...(itemId && { itemId }), ask });
      return askId;
    },
    answer(askId: string, answer: Answer): void {
      const answered = open.get(askId);
      if (!answered) throw trouble('ask-gone', 'This question is over');
      close(askId, answer);
      answered(answer);
    },
    /** Whoever asked does not wait for it any more. */
    withdraw(askId: string): void {
      if (open.has(askId)) close(askId, null);
    },
    stop(): void {
      for (const [askId, answered] of [...open]) {
        answered(null);
        close(askId, null);
      }
    },
    /** Ends the questions nobody can answer any more. The events for it come from `endTurn`. */
    drop(): void {
      for (const answered of open.values()) answered(null);
      open.clear();
    },
  };
}
