import { fieldsOf, type Fields } from '../profile.ts';
import { callOf, listOf } from './opencode-past.ts';
import type { News } from './opencode-server.ts';

/** What the server of OpenCode tells and asks, in the words of the protocol, so that a row looks the same with and without a terminal beside the chat. */

export interface Called { name: string; input: Fields }

const chunk = (sessionUpdate: string, { assistantMessageID, ordinal, delta }: Fields) => ({ sessionUpdate, messageId: `${assistantMessageID}:${ordinal}`, content: { type: 'text', text: String(delta) } });

/** `keyOf`: under which name a call stands in the chat. `calls`: its name comes with its first letters only, so it is kept there until it ends. */
export function updatesOf({ type, data }: News, calls: Map<string, Called>, keyOf: (call: unknown) => string, folder: string): object[] {
  const key = keyOf(data.id);
  const { name, input } = calls.get(key) ?? { name: 'tool', input: {} };
  switch (type) {
    case 'session.text.delta': return [chunk('agent_message_chunk', data)];
    case 'session.reasoning.delta': return [chunk('agent_thought_chunk', data)];
    case 'session.tool.input.started':
      calls.set(key, { name: String(data.name), input: {} });
      return [];
    case 'session.tool.called':
      calls.set(key, { name, input: fieldsOf(data.input) });
      return [...callOf({ id: key, name, state: { input: data.input } }, folder)];
    // It runs, so nobody has to be asked.
    case 'session.tool.progress': return [{ sessionUpdate: 'tool_call_update', toolCallId: key, status: 'in_progress' }];
    case 'session.tool.success':
    case 'session.tool.failed':
      calls.delete(key);
      return [...callOf({ id: key, name, state: { ...data, input, status: type === 'session.tool.success' ? 'completed' : 'error' } }, folder)].slice(1);
    case 'session.shell.started':
    case 'session.shell.ended': {
      const { id, command, cwd, exit } = fieldsOf(data.shell);
      const isOver = type === 'session.shell.ended';
      const text = String(fieldsOf(data.output).output ?? '');
      return [...callOf({ id: keyOf(id), name: 'shell', state: { input: { command, cwd }, ...(isOver && { status: 'completed', content: [{ type: 'text', text }], metadata: { exit } }) } }, folder)].slice(Number(isOver));
    }
    case 'session.compaction.started': return [{ sessionUpdate: 'compaction_update', status: 'in_progress' }];
    case 'session.compaction.ended': return [{ sessionUpdate: 'compaction_update', status: 'completed', ...(data.text ? { summary: [{ type: 'text', text: String(data.text) }] } : {}) }];
    case 'session.compaction.failed': {
      const { type: kind, message } = fieldsOf(data.error);
      return [{ sessionUpdate: 'compaction_update', status: kind === 'aborted' || kind === 'compaction.interrupted' ? 'cancelled' : 'failed', ...(typeof message === 'string' && { error: message }) }];
    }
    case 'session.retry.scheduled': return [{ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': data } }];
    case 'rpc.opencode.goal.changed': return [{ sessionUpdate: 'session_info_update', _meta: { 'opencode/goal': data.goal } }];
    default: return [];
  }
}

const customOf = (key: unknown) => `${key}_custom`;

/** A form as the protocol puts it to a person. Null: it holds something only its own program can show. */
export function requestOf({ id, title, fields }: Fields): Fields | null {
  const all = listOf(fields);
  const shown = all.filter(({ hidden }) => hidden !== true);
  const isOdd = (field: Fields) => field.type === 'external' || listOf(field.when).length > 0 || (field.hidden === true && field.required === true && field.default === undefined);
  if (!shown.length || all.some(isOdd)) return null;
  const properties = shown.flatMap(({ key, type, title, description, options, custom }): [string, object][] => {
    const choices = listOf(options).map((one) => ({ const: one.value, title: one.label, description: one.description }));
    const its = type === 'multiselect' ? { type: 'array', items: { anyOf: choices } } : { type, ...(choices.length && { oneOf: choices }) };
    return [[String(key), { title, description, ...its }], ...(choices.length && custom ? [[customOf(key), { type: 'string' }] as [string, object]] : [])];
  });
  return { mode: 'form', message: title, elicitationId: id, requestedSchema: { type: 'object', properties: Object.fromEntries(properties) } };
}

/** What the person has said to it, field by field. */
export function answerOf({ fields }: Fields, content: Fields): Fields {
  return Object.fromEntries(listOf(fields).flatMap(({ key, type, hidden, default: usual }) => {
    const [chosen, own] = [content[String(key)], content[customOf(key)]];
    const many = [...(Array.isArray(chosen) ? chosen : []), ...(own ? [own] : [])];
    const value = hidden === true ? usual : type === 'multiselect' ? (many.length ? many : undefined) : (own ?? chosen);
    return value === undefined ? [] : [[String(key), value]];
  }));
}
