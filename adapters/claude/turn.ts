import type { SDKRateLimitInfo, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';

import type { AgentEvent } from '../../protocol/events.ts';
import { isFields } from './acts.ts';
import { sdkNow } from './sdk.ts';

export type Trouble = { code: string; text: string };
type Over = Pick<Extract<AgentEvent, { type: 'turn-over' }>, 'how' | 'error'>;
type Limit = Extract<AgentEvent, { type: 'limits' }>['limits'][number];

export interface Turn {
  id: string;
  /** The messages it answers, by the uuid each went out with. */
  messages: Set<string>;
  /** Nobody wrote: background work began it. */
  woken: boolean;
  stopAsked: boolean;
  /** Claude cuts short what it does, to read what waits. */
  givesWay: boolean;
  /** Claude has said something in it. */
  spoke: boolean;
  /** Its last reply was a whole answer, and asked for nothing more. */
  answered: boolean;
  /** What the program said in place of an answer. */
  trouble: Trouble | null;
  /** The plan refused a request in this turn. Alone it means little: paid use may go on. */
  refused: boolean;
  /** The check of its goal could not be made. */
  unchecked: boolean;
}

export const newTurn = (id: string, woken: boolean, messages: string[]): Turn => ({
  id, messages: new Set(messages), woken, stopAsked: false, givesWay: false, spoke: false, answered: false, trouble: null, refused: false, unchecked: false,
});

/**
 * Whether this `result` ends this turn. A chat that is resumed first closes the work of its last process, each with an empty `result` of its
 * own, and a message that only adds to the talk gets one too.
 */
export function endsIt(turn: Turn, result: SDKResultMessage): boolean {
  if (turn.woken) return true;
  if (result.user_message_uuids) return result.user_message_uuids.some((uuid) => turn.messages.has(uuid));
  if (result.origin && result.origin.kind !== 'human') return false;
  return turn.spoke || turn.stopAsked || result.is_error;
}

/** Ends that say more than the error of the last request does. */
const telling = new Set(['prompt_too_long', 'blocking_limit', 'rapid_refill_breaker', 'image_error', 'max_turns', 'budget_exhausted']);

export function howItEnded(turn: Turn, result: SDKResultMessage): Over {
  if (result.subtype === 'success' && !result.is_error) return { how: 'done' };
  // The budget is reached with the answer itself: nothing of this turn is left to do.
  if (result.subtype === 'error_max_budget_usd' && turn.answered) return { how: 'done' };
  if (turn.stopAsked || result.terminal_reason?.startsWith('aborted_')) return { how: 'stopped' };

  const unchecked = result.permission_denials.filter((denial) => denial.auto_mode_unchecked).map((denial) => denial.tool_name);
  if (unchecked.length > 0) return { how: 'failed', error: { code: 'auto_mode_unchecked', text: [...new Set(unchecked)].join(', ') } };

  const said = result.subtype === 'success' ? result.result : result.errors.filter((line) => !line.startsWith('[ede_diagnostic]')).join('\n');
  const text = turn.trouble?.text || said || result.terminal_reason || result.subtype;
  // Without the SDK, as when only an old chat is read, a limit that has no reason of its own is shown as any other failure.
  const isLimit =
    result.terminal_reason === 'five_hour_line_reached' ||
    (turn.trouble?.code === 'rate_limit' && (turn.refused || (sdkNow()?.USAGE_LIMIT_ERROR_PREFIXES ?? []).some((prefix) => text.startsWith(prefix))));
  const reason = result.terminal_reason && telling.has(result.terminal_reason) ? result.terminal_reason : undefined;
  const startup = result.subtype === 'success' ? undefined : result.startup_failure_reason;
  return { how: 'failed', error: { code: isLimit ? 'limit' : (startup ?? reason ?? turn.trouble?.code ?? result.subtype), text } };
}

/** Seconds on the wire; 0 and nonsense mean that nobody knows. */
const time = (seconds: unknown) => (typeof seconds === 'number' && seconds > 1e9 && seconds < 1e11 ? seconds * 1000 : null);

/** `unifiedWindows` and `usageScopes` are not in the type file, but they are what tells all windows at once. */
export function limitsOf(info: SDKRateLimitInfo & { unifiedWindows?: unknown; usageScopes?: unknown }): Limit[] {
  const windows = [info.unifiedWindows, info.usageScopes].flatMap((group) => (isFields(group) ? Object.entries(group) : []));
  const limits = windows.flatMap(([id, window]): Limit[] =>
    isFields(window) && typeof window.utilization === 'number'
      ? [{ id, share: window.utilization, resetsAt: time(window.resetsAt), blocked: window.status === 'rejected' }]
      : [],
  );
  const id = info.rateLimitType;
  if (!id || limits.some((limit) => limit.id === id)) return limits;
  const blocked = info.status === 'rejected';
  const share = info.utilization ?? (blocked ? 1 : undefined);
  return share === undefined ? limits : [...limits, { id, share, resetsAt: time(info.resetsAt), blocked }];
}
