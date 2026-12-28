import path from 'node:path';

import type { SessionUpdate, ToolCallContent, ToolKind } from '@agentclientprotocol/sdk';

import type { Outgoing } from '../../../protocol/commands.ts';
import { inline } from '../../pictures.ts';
import type { Happening, Used } from '../events.ts';
import { fieldsOf, trouble, type Ask, type Fields } from '../profile.ts';

/**
 * The past of an OpenCode session, as `opencode session export` hands it out. Over the protocol it tells the same without times, and nothing at
 * all once the folder of the chat is gone.
 */

export const kinds: Record<string, ToolKind> = {
  write: 'edit', edit: 'edit', patch: 'edit', read: 'read', grep: 'search', glob: 'search', websearch: 'search', shell: 'execute', webfetch: 'fetch', subagent: 'think',
};
/** Notes of the program to the model, or of what the person set. */
const silent = new Set(['agent-switched', 'model-switched', 'location-switched', 'synthetic', 'system', 'skill']);

export const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fieldsOf) : []);

/** What stood there before and after, as far as the difference shows it. */
function sidesOf(patch: string): { oldText: string; newText: string } {
  const lines = patch.slice(patch.indexOf('\n@@') + 1).split('\n').filter((line) => /^[ +-]/.test(line));
  const side = (sign: string) => lines.flatMap((line) => (line[0] === ' ' || line[0] === sign ? [`${line.slice(1)}\n`] : [])).join('');
  return { oldText: side('-'), newText: side('+') };
}

export function diffsIn(metadata: unknown, folder: string): ToolCallContent[] {
  return listOf(fieldsOf(metadata).files).flatMap((file) =>
    typeof file.patch === 'string' && file.patch.includes('\n@@') ? [{ type: 'diff' as const, path: path.resolve(folder, String(file.file)), ...sidesOf(file.patch) }] : []);
}

/** The call, and how it ended if it has. */
export function* callOf(part: Fields, folder: string): Generator<object> {
  const state = fieldsOf(part.state);
  const input = fieldsOf(state.input);
  const place = typeof input.path === 'string' ? [{ path: path.resolve(folder, input.path) }] : [];
  const { id: toolCallId, name } = part;
  yield { sessionUpdate: 'tool_call', toolCallId, name, title: name, kind: kinds[String(name)] ?? 'other', status: 'in_progress', locations: place, rawInput: input };
  if (state.status !== 'completed' && state.status !== 'error') return;
  const said = state.status === 'error' ? [{ type: 'text', text: String(fieldsOf(state.error).message ?? '') }] : listOf(state.content);
  yield {
    sessionUpdate: 'tool_call_update', toolCallId, status: state.status === 'error' ? 'failed' : 'completed',
    content: [...said.map((content) => ({ type: 'content', content })), ...diffsIn(state.metadata, folder)], rawOutput: { metadata: state.metadata },
  };
}

/** It counts the cache beside the input, and what was thought beside the output. */
export function plus(before: Used | null, { tokens, model }: Fields): Used | null {
  const [its, { id, providerID }] = [fieldsOf(tokens), fieldsOf(model)];
  if (!tokens) return before;
  const cache = fieldsOf(its.cache);
  const count = (value: unknown, sum = 0) => sum + (Number(value) || 0);
  return {
    ...(id !== undefined && { model: [providerID, id].filter(Boolean).join('/') }), input: count(its.input, before?.input), output: count(its.output, before?.output) + count(its.reasoning),
    cacheRead: count(cache.read, before?.cacheRead), cacheWritten: count(cache.write, before?.cacheWritten),
  };
}

/** What a person has sent. A file that is no picture is named among the words. */
export function personIn(id: string, { text, files }: Fields): Outgoing {
  const sent = listOf(files).map(({ name, mime, data }) => (typeof data === 'string' && String(mime).startsWith('image/') ? inline(String(mime), data) : `[${name ?? mime ?? 'file'}]`));
  return { id, text: [text, ...sent.filter((one) => typeof one === 'string')].filter(Boolean).join('\n'), files: sent.filter((one) => typeof one !== 'string') };
}

export async function* opencodePast(session: string, _environment: NodeJS.ProcessEnv, ask: Ask): AsyncGenerator<{ at: number; happening: Happening }> {
  // Without `--standalone` this would start a service of its own that stays.
  const { code, said } = await ask(['session', 'export', session, '--standalone']);
  // It has no record of it, or it is older than 2.0.
  if (code !== 0) throw trouble('no-export', session);
  const { info, messages } = JSON.parse(said) as { info: Fields; messages: Fields[] };
  const folder = String(fieldsOf(info.location).directory ?? '/');
  let isOpen = false;
  let error: Fields | null = null;
  /** What the answers of the turn have used so far. */
  let used: Used | null = null;
  for (const message of messages) {
    const at = Number(fieldsOf(message.time).created);
    const id = String(message.id);
    const update = (one: object) => ({ at, happening: { type: 'update', update: one as SessionUpdate, at } as const });
    switch (message.type) {
      case 'user': {
        const person = personIn(id, message);
        yield { at, happening: isOpen ? { type: 'person', message: person } : { type: 'begin', person } };
        break;
      }
      case 'assistant':
        error = message.error ? fieldsOf(message.error) : null;
        used = plus(used, message);
        for (const [index, part] of listOf(message.content).entries()) {
          const messageId = `${id}:${index}`;
          if (part.type === 'tool') for (const one of callOf(part, folder)) yield update(one);
          else yield update({ sessionUpdate: part.type === 'reasoning' ? 'agent_thought_chunk' : 'agent_message_chunk', messageId, content: { type: 'text', text: String(part.text ?? `[${part.type}]`) } });
        }
        break;
      case 'shell': {
        const { command, exit } = message;
        const output = typeof message.output === 'string' ? message.output : fieldsOf(message.output).text;
        yield* [...callOf({ id, name: 'shell', state: { status: 'completed', input: { command }, content: [{ type: 'text', text: String(output ?? '') }], metadata: { exit } } }, folder)].map(update);
        break;
      }
      case 'compaction':
        if (message.status !== 'running') yield update({ sessionUpdate: 'compaction_update', status: message.status === 'failed' ? 'failed' : 'completed', ...(typeof message.summary === 'string' && { summary: [{ type: 'text', text: message.summary }] }) });
        continue;
      case 'idle':
        if (!isOpen) continue;
        yield { at, happening: {
          type: 'over', how: message.outcome === 'succeeded' ? 'done' : error ? 'failed' : 'stopped', ...(used && { used }),
          ...(message.outcome !== 'succeeded' && error && { error: { code: String(error.type), text: String(error.message ?? error.type) } }),
        } };
        isOpen = false;
        used = null;
        continue;
      default:
        // One of a newer OpenCode is shown as it stands.
        if (silent.has(String(message.type))) continue;
        yield update({ ...message, sessionUpdate: message.type });
    }
    isOpen = true;
  }
  if (isOpen && used) yield { at: Number(fieldsOf(messages.at(-1)!.time).created), happening: { type: 'over', how: 'stopped', used } };
}
