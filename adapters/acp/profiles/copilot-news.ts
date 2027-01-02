import type { ContextPart } from '../../../protocol/events.ts';
import { fieldsOf, type Aside, type Failed, type Fields } from '../profile.ts';
import { usageIn } from './copilot-usage.ts';

/** What Copilot has beside the protocol stands under this name (`copilot help acp`). */
export const its = 'github.com/copilot';

/** Events of its own sessions that it is asked to tell beside the protocol. */
export const wanted = ['assistant.usage', 'session.usage_info', 'session.compaction_start', 'session.compaction_complete', 'session.error', 'subagent.started', 'subagent.completed', 'subagent.failed'];

/** Its kinds of trouble as the numbers the protocol has: to sign in, and the end of the plan. By the types of the SDK; only "query" was seen here. */
const troubles = new Map([['authentication', -32000], ['quota', -32003], ['rate_limit', -32003]]);

/** What fills its context, where its version says it. */
function partsIn(told: Fields): { _meta?: { parts: ContextPart[] } } {
  const parts = ([['system', told.systemTokens], ['tools', told.toolDefinitionsTokens], ['messages', told.conversationTokens]] as const).flatMap(([kind, tokens]) => (typeof tokens === 'number' && tokens > 0 ? [{ kind, tokens }] : []));
  return parts.length > 0 ? { _meta: { parts } } : {};
}

/** One of these in our words. `agentId`: it is about a subagent. */
export function newsOf({ type, data, agentId }: Fields): (Aside | Failed)[] {
  const told = fieldsOf(data);
  if (type === 'assistant.usage') return usageIn(told, agentId !== undefined);
  if (type === 'subagent.started') return [{ type: 'child', session: String(agentId), title: String(told.agentDescription ?? ''), state: 'working', ...(typeof told.toolCallId === 'string' && { callId: told.toolCallId }) }];
  if (type === 'subagent.completed' || type === 'subagent.failed') return [{ type: 'child', session: String(agentId), title: '', state: type === 'subagent.completed' ? 'ok' : 'failed' }];
  // No `assistant.usage` tells of the request that compacts.
  const used = type === 'session.compaction_complete' && told.compactionTokensUsed ? usageIn(fieldsOf(told.compactionTokensUsed), true) : [];
  // How full a subagent is says nothing of the chat, and of its trouble the agent hears in the result of its call.
  if (agentId !== undefined) return used;
  if (type === 'session.error') return [{ type: 'failed', code: troubles.get(String(told.errorType)) ?? -32603, text: String(told.message ?? 'Copilot did not say why') }];
  if (type === 'session.usage_info') return [{ type: 'update', update: { sessionUpdate: 'usage_update', used: Number(told.currentTokens), size: Number(told.tokenLimit), ...partsIn(told) } }];
  const compaction = { sessionUpdate: 'compaction_update' as const, compactionId: String(told.compactionAttemptId) };
  if (type === 'session.compaction_start') return [{ type: 'update', update: { ...compaction, status: 'in_progress' } }];
  if (type !== 'session.compaction_complete') return [];
  return [...used, {
    type: 'update',
    update: told.success === true
      ? { ...compaction, status: 'completed', summary: [{ type: 'text', text: String(told.summaryContent ?? '') }] }
      : { ...compaction, status: 'failed', ...(typeof told.error === 'string' && { error: told.error }) },
  }];
}

/**
 * What it notes by itself, which comes as words of its model but without an id: which file it made, that it was stopped or has compacted, and how many skills were too
 * long for it. An error `session.error` tells too, but not when the past is read.
 */
const isNote = (text: string, isPast: boolean) => /^(?:Info: |Compacted conversation history|Warning: \d+ of \d+ skills )/.test(text) || (!isPast && text.startsWith('Error: '));

/** An update of the protocol without what is wrong in it here. Null: it is not for the person, or `newsOf` tells it better. */
export function mended(update: Fields, _isFolding = false, isPast = false): Fields | null {
  const { sessionUpdate, messageId, content, rawInput, rawOutput, kind, title } = update;
  if (sessionUpdate === 'usage_update' || (sessionUpdate === 'agent_message_chunk' && messageId === undefined && isNote(String(fieldsOf(content).text), isPast))) return null;
  if (sessionUpdate !== 'tool_call' && sessionUpdate !== 'tool_call_update') return update;
  const input = fieldsOf(rawInput);
  // What a file holds, and why a call failed, stand only there.
  const said = fieldsOf(rawOutput).content ?? fieldsOf(rawOutput).message;
  const isHelper = kind === 'other' && typeof input.agent_type === 'string' && typeof input.prompt === 'string';
  return {
    ...update,
    // A patch is its input as a whole.
    ...(typeof rawInput === 'string' && { rawInput: { input: rawInput } }),
    // Of a file that was not there it says that it was empty.
    ...(Array.isArray(content) && { content: content.map((part) => (fieldsOf(part).oldText === '' ? { ...fieldsOf(part), oldText: null } : part)) }),
    ...(content === undefined && typeof said === 'string' && { content: [{ type: 'content', content: { type: 'text', text: said } }] }),
    // The tool of a server is named only here, as `<server>-<tool>`, and a question about it has the title its server gives it. The title of a command is the command,
    // which has another kind, and that of a subagent is anything.
    ...(isHelper ? { name: 'task', rawInput: { ...input, agent: input.agent_type } } : kind === 'other' && typeof title === 'string' && { name: title.replace(/^cindertrack-(?=\w+$)/, 'cindertrack_') }),
  };
}
