import type { Act, Answer, Ask } from '../../protocol/events.ts';
import { withoutShown } from '../planned.ts';
import type { JsonRecord } from './wire.ts';

/** Pi's dialogs as questions, and a person's answers as Pi wants them. */

export const permissionAsk = (act: Act, input: unknown): Ask => ({
  kind: 'permission', act,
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
