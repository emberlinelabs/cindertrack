import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';

import { fieldsOf, type Fields } from '../profile.ts';
import type { Called } from './steps.ts';

/** What Antigravity's program asks, as `agy acp` would have asked it (`asks.ts`), and what is said back. */

export const requestOf = (sessionId: string, { id, name, kind, input }: Called): RequestPermissionRequest => ({
  sessionId, toolCall: { toolCallId: id, name, kind, rawInput: input, status: 'pending' } as RequestPermissionRequest['toolCall'],
  options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }],
});
export const isAllowed = (reply: unknown): boolean | null => {
  const { outcome, optionId } = fieldsOf(fieldsOf(reply).outcome);
  return outcome === 'selected' ? optionId === 'allow' : null;
};

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const questionsIn = ({ input }: Called) => listOf(input.questions).map(fieldsOf).map(({ question, options, is_multi_select: isMany }) => ({ text: String(question ?? ''), options: listOf(options).map(String), isMany: isMany === true }));

/** Each question is a field with its choices, and one beside it for words of one's own. */
export function formOf(call: Called): Fields {
  const properties = questionsIn(call).flatMap(({ text, options, isMany }, at) => {
    const choices = options.map((title, index) => ({ const: String(index), title }));
    return [[`q${at}`, isMany ? { type: 'array', description: text, items: { anyOf: choices } } : { type: 'string', description: text, oneOf: choices }], [`q${at}_custom`, { type: 'string' }]];
  });
  return { mode: 'form', message: '', toolCallId: call.id, requestedSchema: { type: 'object', properties: Object.fromEntries(properties) } };
}

/** The answers as the program itself hands them to the model. Null: the person passed all of them over. `count`: how many questions there are. */
export function repliesOf(call: Called, reply: unknown): { count: number; text: string | null; isWithdrawn: boolean } {
  const { action, content } = fieldsOf(reply);
  const given = fieldsOf(content);
  const questions = questionsIn(call);
  const answers = questions.map(({ options }, at) => [...[given[`q${at}`] ?? []].flat().map((index) => options[Number(index)] ?? ''), ...(given[`q${at}_custom`] ? [String(given[`q${at}_custom`])] : [])].join(', '));
  return { count: questions.length, isWithdrawn: action === 'cancel', text: action === 'accept' && answers.some(Boolean) ? answers.map((answer, at) => `A${at + 1}: ${answer || '(skipped)'}`).join('\n') : null };
}
