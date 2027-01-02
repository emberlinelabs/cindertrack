import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';

import type { AgentEvent } from '../../protocol/events.ts';
import { isFields, type Fields } from './acts.ts';
import type { Course, Tokens } from './course.ts';

const number = (value: unknown) => (typeof value === 'number' ? value : 0);
export const tokensOf = (usage: Fields): Tokens => ({
  input: number(usage.input_tokens),
  cacheRead: number(usage.cache_read_input_tokens),
  cacheWritten: number(usage.cache_creation_input_tokens),
  output: number(usage.output_tokens),
});
const parts = ['input', 'cacheRead', 'cacheWritten', 'output'] as const;
/** The replies carry the name of a model without the mark of its large window. */
const plain = (model: string) => model.replace(/\[1m\]$/, '');

export function count(course: Course, model: string, tokens: Tokens) {
  const before = course.counted?.get(plain(model));
  course.counted?.set(plain(model), before ? (Object.fromEntries(parts.map((part) => [part, before[part] + tokens[part]])) as Tokens) : tokens);
}

export const context = (course: Course) =>
  course.window === null || course.contextUsed === null ? {} : { context: { used: course.contextUsed, size: course.window } };

/** The life of the cache begins anew with each request that uses it. What is kept for five minutes stands behind what is kept for an hour. */
export function cacheLeft(course: Course, { cache_creation: written }: Fields, took: number): { cacheMs?: number } {
  const { ephemeral_5m_input_tokens: short, ephemeral_1h_input_tokens: long } = isFields(written) ? written : {};
  if (number(short) > 0) course.cacheLife = 5 * 60_000;
  else if (number(long) > 0) course.cacheLife = 60 * 60_000;
  return course.cacheLife === null ? {} : { cacheMs: Math.max(0, course.cacheLife - took) };
}

/** What fills it: null once it was compacted, for then it is filled with something else. */
export function fillWith(course: Course, filled: Course['filled']) {
  const its = JSON.stringify(filled);
  if (filled && its === course.filledTold) return;
  course.filled = filled;
  course.filledTold = its;
}

/** Says how full the room is now, when it is not what was said last. */
export function tellContext(course: Course, out: AgentEvent[]) {
  const now = context(course);
  if (!now.context || (JSON.stringify(now) === course.contextTold && !course.filled)) return;
  course.contextTold = JSON.stringify(now);
  if (course.filled) Object.assign(now.context, course.filled);
  course.filled = null;
  out.push({ type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, ...now });
}

/** The sum of the session begins at nothing again when its talk is cleared. */
export function settleCost(course: Course, out: AgentEvent[], sum: number) {
  if (!course.cost) return;
  course.cost = { paid: course.cost.paid + (sum >= course.cost.sum ? sum - course.cost.sum : sum), sum };
  out.push({ type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, cost: course.cost.paid, ...(course.turn?.stopAsked && course.isAsking !== false && { cut: true as const }) });
  if (course.isAsking) course.isAsking = false;
}

/** Tells what no reply has told: helpers, replies that were cut off, and the program's own requests. */
export function settleTokens(course: Course, out: AgentEvent[], message: SDKResultMessage) {
  const sums = Object.entries(message.modelUsage).map(([model, usage]): [string, Tokens] => [
    plain(model), { input: usage.inputTokens, cacheRead: usage.cacheReadInputTokens, cacheWritten: usage.cacheCreationInputTokens, output: usage.outputTokens },
  ]);
  for (const [model, sum] of course.counted ? sums : []) {
    const before = course.counted!.get(model);
    const rest = Object.fromEntries(parts.map((part) => [part, Math.max(0, sum[part] - (before?.[part] ?? 0))])) as Tokens;
    if (parts.some((part) => rest[part] > 0)) out.push({ type: 'used', model, ...(model !== plain(course.model ?? '') && { aside: true as const }), ...rest });
  }
  if (sums.length > 0 || course.counted) course.counted = new Map(sums);
  // The size under the long name of a model must not be taken for the short one's.
  const window = course.model ? message.modelUsage[course.model]?.contextWindow : undefined;
  // It is what the model could take; where Claude folds is known better, once it was asked.
  if (window) course.window ??= window;
  tellContext(course, out);
}
