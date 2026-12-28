import type { SessionUpdate, ToolCallContent, ToolKind } from '@agentclientprotocol/sdk';

import { fieldsOf, type Fields } from '../profile.ts';
import type { Line } from './transcript.ts';

/** What Antigravity's hooks and its log say of a step, as `agy acp` would say it, so that a chat reads alike with its terminal and without (`events.ts`). */

const kinds: Record<string, ToolKind> = { run_command: 'execute', write_file: 'edit', edit_file: 'edit', read_file: 'read' };

export interface Called { id: string; name: string; input: Fields; kind: ToolKind }
type CallUpdate = Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>;

function objectIn(value: unknown): Fields {
  if (typeof value !== 'string') return fieldsOf(value);
  try {
    return fieldsOf(JSON.parse(value));
  } catch {
    return {};
  }
}

/** `toolCall` of a hook; null: it names none. */
export function calledIn(toolCall: unknown): Called | null {
  const { id, name, args } = fieldsOf(toolCall);
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  const { ServerName, ToolName, Arguments } = fieldsOf(args);
  // A tool that the model was not given itself is called through another one.
  const isThrough = name === 'call_mcp_tool' && typeof ServerName === 'string' && typeof ToolName === 'string';
  const its = isThrough ? `mcp_${ServerName}_${ToolName}` : name;
  // A server that comes with a plugin has the name of that before its own (`launch.ts`).
  return { id, name: its.replace(/^mcp_cindertrack_cindertrack_/, 'mcp_cindertrack_'), input: isThrough ? objectIn(Arguments) : fieldsOf(args), kind: kinds[name] ?? 'other' };
}

/** `before`: what stands in a file now; null: it is not there. */
function diffsOf({ name, input }: Called, before: (file: string) => string | null): ToolCallContent[] {
  const { Path: file, Content: whole, Edits: edits } = input;
  if (typeof file !== 'string') return [];
  if (name === 'write_file' && typeof whole === 'string') {
    const old = before(file);
    return [{ type: 'diff', path: file, ...(old !== null && { oldText: old }), newText: whole }];
  }
  return name === 'edit_file' && Array.isArray(edits) ? edits.map(fieldsOf).map(({ Target, Replacement }) => ({ type: 'diff', path: file, oldText: String(Target ?? ''), newText: String(Replacement ?? '') })) : [];
}

export const startOf = (call: Called, before: (file: string) => string | null): CallUpdate =>
  ({ sessionUpdate: 'tool_call', toolCallId: call.id, name: call.name, title: call.name, kind: call.kind, rawInput: call.input, status: 'in_progress', content: diffsOf(call, before) }) as CallUpdate;

const failed: ReadonlySet<string> = new Set(['ERROR', 'INVALID', 'CANCELED', 'INTERRUPTED']);

/** `line`: what is logged of the call. While a command goes on in the background it is not over. */
export function resultOf(toolCallId: string, { status, content, error, exit_code: code }: Pick<Line, 'status' | 'content' | 'error' | 'exit_code'>): CallUpdate {
  const text = failed.has(status) ? error || content : content;
  return {
    sessionUpdate: 'tool_call_update', toolCallId, status: failed.has(status) ? 'failed' : status === 'RUNNING' ? 'in_progress' : 'completed',
    ...(text && { content: [{ type: 'content', content: { type: 'text', text } }] }), ...(code !== undefined && { rawOutput: { exit_code: code } }),
  } as CallUpdate;
}

/** `isPlanning`: the program itself writes "/plan" before what is typed in that mode. */
export function personIn({ content = '' }: Line, isPlanning: boolean): string {
  const words = /^<USER_REQUEST>\n([\s\S]*)\n<\/USER_REQUEST>/.exec(content)?.[1] ?? content;
  return isPlanning ? words.replace(/^\/plan ?/, '') : words;
}

/** No hook tells of a turn that was stopped, or that ended with a refusal: only its last step does. */
export const isCut = (line: Line | undefined): boolean => line !== undefined && (line.status === 'CANCELED' || (line.status === 'ERROR' && /^context canceled|user denied permission/m.test(line.error ?? '')));
