import type { Outgoing } from '../../protocol/commands.ts';
import type { Act, AgentEvent } from '../../protocol/events.ts';
import { isKeyOver } from '../why.ts';
import { actDone, actOf, outputOf, type Desk } from './acts.ts';
import { refusal } from './gate.ts';
import type { JsonRecord } from './wire.ts';

/** Turns what Pi says into what a chat shows. Everything it has to remember between two records is in `Course`. */

/** In what Pi and its kin differ. */
export interface Ways {
  label: string;
  /** Its commands for signing in, and for fetching the list of models anew. */
  signIn: string;
  renewModels: string;
  actOf: typeof actOf;
  actDone: typeof actDone;
}
export const itsWays: Ways = { label: 'Pi', signIn: 'pi auth login <provider>', renewModels: 'pi update --models', actOf, actDone };

export interface Course {
  newId(): string;
  desk: Desk;
  ways: Ways;
  turnId: string | null;
  stopping: boolean;
  /** Pi has said the person's message back; the next one it says is a steered one. */
  heard: boolean;
  /** Steered and not yet read by Pi, oldest first. Null: words that stand elsewhere already, as the note of an answer does. */
  steered: { message: Outgoing | null; body: JsonRecord }[];
  /** The blocks of the answer that is being written, by Pi's `contentIndex`. */
  blocks: Map<number, { itemId: string; text: string }>;
  calls: Call[];
  /** Questions without an answer. */
  asks: Set<string>;
  /** How the last answer of the model ended. */
  last: { reason: string; error: string };
  /** Tokens the model can hold. */
  contextSize: number;
  cacheLife: number | null;
}

interface Call { callId: string; itemId: string; act: Act; input: unknown; parent?: string; asked: boolean; refused: boolean }

export function newCourse(newId: () => string, desk: Desk, ways = itsWays): Course {
  return {
    newId, desk, ways, turnId: null, stopping: false, heard: false, steered: [], blocks: new Map(), calls: [], asks: new Set(),
    last: { reason: '', error: '' }, contextSize: 0, cacheLife: null,
  };
}

export function beginTurn(course: Course, message: Outgoing | null): AgentEvent[] {
  course.turnId = course.newId();
  Object.assign(course, { stopping: false, heard: false, steered: [], last: { reason: '', error: '' } });
  if (!message) return [{ type: 'turn-began', turnId: course.turnId, woken: true }];
  return [{ type: 'turn-began', turnId: course.turnId }, wordsOf(message)];
}

const wordsOf = ({ id, text, files }: Outgoing): AgentEvent => ({ type: 'words', itemId: id, who: 'person', full: text, ...(files.length && { files }) });

/** Ends the turn with everything in it that is still open. */
export function endTurn(course: Course, how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }): AgentEvent[] {
  if (!course.turnId) return [];
  const events: AgentEvent[] = [];
  for (const askId of course.asks) events.push({ type: 'ask-over', askId, answer: null });
  for (const call of course.calls) events.push(actEvent(call, 'failed'));
  events.push({ type: 'turn-over', turnId: course.turnId, how, ...(error && { error }) });
  course.asks.clear();
  course.blocks.clear();
  Object.assign(course, { turnId: null, stopping: false, calls: [] });
  return events;
}

/** The row a question belongs to: calls are asked about one by one as they begin, also two with the same id. */
export function callToAsk(course: Course, callId: unknown): Call | undefined {
  return course.calls.findLast((call) => call.callId === callId && !call.asked);
}

const actEvent = ({ itemId, act, parent }: Call, state: 'running' | 'ok' | 'failed' | 'refused', output?: ReturnType<typeof outputOf>): AgentEvent => ({
  type: 'act', itemId, act, state, ...(output && { output }), ...(parent && { parent }),
});

export function read(course: Course, record: JsonRecord): AgentEvent[] {
  const said = (level: 'info' | 'warning', text: string): AgentEvent[] => [{ type: 'said', itemId: course.newId(), level, text }];
  const pi = record as Record<string, any>;
  const { label } = course.ways;

  if (pi.type === 'compaction_start') return [{ type: 'folding', on: true }];
  if (pi.type === 'compaction_end') {
    const over: AgentEvent = { type: 'folding', on: false };
    // Whoever asked for it hears the same as the answer to that.
    if (pi.errorMessage) return pi.reason === 'manual' ? [over] : [over, ...said('warning', String(pi.errorMessage))];
    if (!pi.result) return [over];
    return [{ type: 'folded', itemId: course.newId(), reason: pi.reason === 'manual' ? 'person' : 'full', ...(pi.result.summary && { summary: String(pi.result.summary) }) }, ...usedBy(pi.result.usage)];
  }
  if (pi.type === 'extension_error') return said('warning', `An extension of ${label} failed (${pi.extensionPath}): ${pi.error}`);
  // Work that an extension began by itself.
  if (pi.type === 'agent_start') return course.turnId ? [] : beginTurn(course, null);
  if (!course.turnId) return [];

  switch (pi.type) {
    case 'message_start':
      if (pi.message?.role === 'assistant') course.blocks.clear();
      if (pi.message?.role !== 'user') return [];
      if (course.heard) {
        const message = course.steered.shift()?.message;
        return message ? [wordsOf(message)] : [];
      }
      course.heard = true;
      return [];
    case 'message_update': return written(course, pi.assistantMessageEvent ?? {});
    case 'message_end': return messageOver(course, pi.message ?? {});
    case 'tool_execution_start': {
      const parent = course.calls.find((call) => call.callId === pi.parentToolCallId)?.itemId;
      const call: Call = { callId: pi.toolCallId, itemId: course.newId(), act: course.ways.actOf(String(pi.toolName), pi.args, course.desk), input: pi.args, asked: false, refused: false, ...(parent && { parent }) };
      course.calls.push(call);
      return [actEvent(call, 'running')];
    }
    case 'tool_execution_update': {
      const call = course.calls.find((one) => one.callId === pi.toolCallId);
      const output = call && outputOf(call.act, pi.partialResult, true);
      return output ? [actEvent(call, 'running', output)] : [];
    }
    case 'tool_execution_end': return callOver(course, pi);
    case 'auto_retry_start':
      return said('info', `${label} tries again in ${Math.round(Number(pi.delayMs) / 1000)} s (${pi.attempt} of ${pi.maxAttempts}): ${sentenceOf(String(pi.errorMessage))}`);
    case 'agent_settled': {
      const { reason, error } = course.last;
      if (course.stopping || pi.aborted === true || reason === 'aborted') return endTurn(course, 'stopped');
      if (reason === 'error') return endTurn(course, 'failed', explain(error, course.ways));
      return [...(reason === 'length' ? said('warning', 'The answer was cut because it became too long. Ask to go on.') : []), ...endTurn(course, 'done')];
    }
    default: return [];
  }
}

function written(course: Course, piece: Record<string, any>): AgentEvent[] {
  const kind = /^(text|thinking)_(delta|end)$/.exec(piece.type);
  if (!kind) return [];
  const isWords = kind[1] === 'text';
  if (kind[2] === 'end') return blockIs(course, piece.contentIndex, isWords, piece.content);
  if (!piece.delta) return [];
  const block = course.blocks.get(piece.contentIndex) ?? { itemId: course.newId(), text: '' };
  course.blocks.set(piece.contentIndex, block);
  block.text += piece.delta;
  return [blockEvent(block.itemId, isWords, { add: piece.delta })];
}

/** The whole block. It is told only when it is not what the pieces made already. */
function blockIs(course: Course, index: number, isWords: boolean, text: unknown): AgentEvent[] {
  const block = course.blocks.get(index);
  if (typeof text !== 'string' || text === (block?.text ?? '')) return [];
  const itemId = block?.itemId ?? course.newId();
  course.blocks.set(index, { itemId, text });
  return [blockEvent(itemId, isWords, { full: text })];
}

const blockEvent = (itemId: string, isWords: boolean, text: { add: string } | { full: string }): AgentEvent =>
  isWords ? { type: 'words', itemId, who: 'agent', ...text } : { type: 'thought', itemId, ...text };

function messageOver(course: Course, message: Record<string, any>): AgentEvent[] {
  // Tools that ask models of their own.
  if (message.role === 'toolResult') return usedBy(message.usage);
  if (message.role !== 'assistant') return [];
  course.last = { reason: String(message.stopReason), error: String(message.errorMessage ?? '') };
  const blocks: Record<string, any>[] = Array.isArray(message.content) ? message.content : [];
  const events = blocks.flatMap((block, index) => {
    if (block?.type === 'text') return blockIs(course, index, true, block.text);
    return block?.type === 'thinking' ? blockIs(course, index, false, block.thinking) : [];
  });
  const context = message.usage?.totalTokens && course.contextSize ? { used: message.usage.totalTokens, size: course.contextSize } : undefined;
  return [...events, ...usedBy(message.usage, `${message.provider}/${message.model}`, { ...cacheLeft(course, message.usage ?? {}), ...(context && { context }) })];
}

function usedBy(usage: Record<string, any> | undefined, model?: string, more: { cacheMs?: number; context?: { used: number; size: number } } = {}): AgentEvent[] {
  const { input = 0, output = 0, cacheRead = 0, cacheWrite = 0 } = usage ?? {};
  if (!(input + output + cacheRead + cacheWrite)) return [];
  return [{ type: 'used', ...(model && { model }), input, cacheRead, cacheWritten: cacheWrite, output, ...more }];
}

/** Pi tells `cacheWrite1h` only for providers that say how long they keep what: an hour, else five minutes. Of all others it is not known. */
function cacheLeft(course: Course, { cacheWrite = 0, cacheWrite1h }: Record<string, any>): { cacheMs?: number } {
  if (cacheWrite1h === undefined) course.cacheLife = null;
  else if (cacheWrite > 0) course.cacheLife = (cacheWrite1h < cacheWrite ? 5 : 60) * 60_000;
  return course.cacheLife === null ? {} : { cacheMs: course.cacheLife };
}

function callOver(course: Course, pi: Record<string, any>): AgentEvent[] {
  // Two calls may carry one id. A refused one is told by its words, else the oldest has ended.
  const same = course.calls.filter((call) => call.callId === pi.toolCallId);
  const isRefusal = JSON.stringify(pi.result ?? '').includes(refusal);
  const call = same.find((one) => one.refused === isRefusal) ?? same[0];
  if (!call) return [];
  course.calls.splice(course.calls.indexOf(call), 1);
  if (call.refused) return [actEvent(call, 'refused')];
  const state = pi.isError ? 'failed' : 'ok';
  return [actEvent({ ...call, act: pi.isError ? call.act : course.ways.actDone(call.act, pi.result) }, state, outputOf(call.act, pi.result, false))];
}

/** `410: {"message":"…"}` is how Pi hands on what a provider said. */
function sentenceOf(said: string): string {
  const [, status, body] = /^(\d{3}):? (\{[^]*\})$/.exec(said) ?? [];
  if (!body) return said;
  try {
    const { message, error } = JSON.parse(body);
    const sentence = message ?? error?.message;
    return typeof sentence === 'string' ? `${sentence} (${status})` : said;
  } catch {
    return said;
  }
}

/** Names an error of a provider, so that the right way out can be offered. Its own sentence stays as it is. */
export function explain(said: string, { label, signIn, renewModels }: Ways = itsWays): { code: string; text: string } {
  const text = sentenceOf(said) || `${label} gave no reason`;
  const is = (form: RegExp) => form.test(said);
  if (is(/\b410\b|has been deprecated|no longer available|model[^.]{0,80}(not found|does not exist)/i)) {
    return { code: 'model-gone', text: `${text}\nChoose another model, or run \`${renewModels}\`.` };
  }
  if (is(/\b403\b[^]*(model|access)[^]*disabled/i)) return { code: 'model-off', text: `${text}\nChoose another model.` };
  if (isKeyOver(text)) return { code: 'provider', text };
  if (is(/\b401\b|invalid_grant|unauthori[sz]ed|(invalid|incorrect|no) api key/i)) return { code: 'signed-out', text: `${text}\nSign in again with \`${signIn}\`.` };
  if (is(/usage limit|quota|limit reached/i)) return { code: 'limit', text };
  if (is(/context[ _](length|window|limit)|prompt is too long|too many tokens/i)) return { code: 'context-full', text: `${text}\nCompact the chat or begin a new one.` };
  if (is(/\b(429|5\d\d)\b|rate.?limit|overloaded|timed? ?out|connection|network|fetch failed/i)) return { code: 'busy', text };
  return { code: 'provider', text };
}
