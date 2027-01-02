import type { SDKUserMessage, SDKUserMessageReplay } from '@anthropic-ai/claude-agent-sdk';

import type { AgentEvent, Output } from '../../protocol/events.ts';
import { actOf, changedAct, isFields, outputOf, type Fields } from './acts.ts';
import { livesBehind } from './background.ts';
import type { Course, Running, Step, TaskOver } from './course.ts';

type State = Extract<AgentEvent, { type: 'act' }>['state'];

function tellAct(out: AgentEvent[], itemId: string, { act, parent }: Pick<Running, 'act' | 'parent'>, state: State, output?: Output) {
  out.push({ type: 'act', itemId, act, state, ...(output && { output }), ...(parent && { parent }) });
}

/** A question and a plan have rows of their own, and the steps are one list. */
const quietTools = new Set(['AskUserQuestion', 'ExitPlanMode', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
const stepStates: Record<string, Step['state']> = { pending: 'open', in_progress: 'doing', completed: 'done' };

export function call(course: Course, out: AgentEvent[], id: string, name: string, input: Fields, parent?: string) {
  if (course.acts.has(id) || course.quiet.has(id)) return;
  if (quietTools.has(name)) {
    course.quiet.set(id, { name, input, parent });
    return;
  }
  const running: Running = { name, input, act: actOf(name, input), parent, settled: false };
  course.acts.set(id, running);
  tellAct(out, id, running, 'running');
}

/** One list for each turn, or each helper; it stays open so that it can still change. */
function tellSteps(course: Course, out: AgentEvent[], steps: Step[], parent?: string) {
  if (!course.turn) return;
  const itemId = `${parent ?? course.turn.id}/steps`;
  const running: Running = { name: 'steps', input: {}, act: { kind: 'plan', steps }, parent, settled: true };
  course.acts.set(itemId, running);
  tellAct(out, itemId, running, 'running');
}

/** `tool_result_meta` is not in the type file. */
type ResultMeta = { id: string; call_ended?: string; permission_decision?: { decision?: string; source?: string } };
export type UserMessage = (SDKUserMessage | SDKUserMessageReplay) & { tool_result_meta?: ResultMeta[] };

/** What the tools gave back. */
export function takeResults(course: Course, out: AgentEvent[], message: UserMessage) {
  const { content } = message.message;
  for (const block of typeof content === 'string' ? [] : content) {
    if (block.type !== 'tool_result') continue;
    const meta = message.tool_result_meta?.find((one) => one.id === block.tool_use_id);
    const isRefused =
      course.refused.delete(block.tool_use_id) || meta?.permission_decision?.decision === 'reject' || meta?.call_ended === 'stopped_before_run';
    // What Claude is told of a no or a stop is not for the person who said it.
    const byPerson = message.tool_use_result === 'User rejected tool use' || meta?.permission_decision?.source === 'user_reject';
    returned(course, out, block.tool_use_id, byPerson ? { is_error: true } : block, message.tool_use_result, isRefused);
  }
}

type Block = { content?: unknown; is_error?: boolean };

function returned(course: Course, out: AgentEvent[], id: string, block: Block, result: unknown, isRefused: boolean) {
  const quiet = course.quiet.get(id);
  if (quiet) {
    course.quiet.delete(id);
    if (block.is_error && !isRefused) {
      tellAct(out, id, { act: { kind: 'other', name: quiet.name, input: quiet.input }, parent: quiet.parent }, 'failed', outputOf(quiet.name, block, result));
    } else if (!block.is_error) takeSteps(course, out, quiet, result);
    return;
  }
  const running = course.acts.get(id);
  if (!running) return;
  running.act = changedAct(running.act, result);
  const model = isFields(result) && typeof result.resolvedModel === 'string' ? result.resolvedModel : undefined;
  if (running.act.kind === 'helper' && model) running.act = { ...running.act, model };

  const begun = isFields(result) && (Boolean(result.backgroundTaskId) || result.status === 'async_launched' || result.status === 'remote_launched');
  if (isFields(result) && typeof result.backgroundTaskId === 'string') {
    // The SDK has no word for the field, so what Claude itself is told stands in for it.
    const file = result.backgroundOutputPath ?? /Output is being written to: (.+?\.output)\b/.exec(outputOf('', block, undefined)?.text ?? '')?.[1];
    if (typeof file === 'string') course.background.prints.set(result.backgroundTaskId, file);
  }
  if (!block.is_error && (begun || livesBehind(course.background, id))) {
    running.settled = true;
    // That a helper was sent off is said to Claude alone. For a command it names the file with the output.
    tellAct(out, id, running, 'running', running.act.kind === 'helper' ? undefined : outputOf(running.name, block, result));
    return;
  }
  close(course, out, id, block.is_error ? (isRefused ? 'refused' : 'failed') : 'ok', outputOf(running.name, block, result, running.input));
}

function takeSteps(course: Course, out: AgentEvent[], { name, input, parent }: { name: string; input: Fields; parent?: string }, result: unknown) {
  if (name === 'TodoWrite' && Array.isArray(input.todos)) {
    const steps = input.todos.filter(isFields).map((todo) => ({ text: String(todo.content), state: stepStates[String(todo.status)] ?? 'open' }));
    tellSteps(course, out, steps, parent);
    return;
  }
  const made = name === 'TaskCreate' && isFields(result) && isFields(result.task) ? result.task : undefined;
  if (made) course.steps.set(String(made.id), { text: String(made.subject), state: 'open' });
  else if (name === 'TaskUpdate') {
    const id = String(input.taskId);
    const step = course.steps.get(id);
    if (!step) return;
    if (input.status === 'deleted') course.steps.delete(id);
    else course.steps.set(id, { text: typeof input.subject === 'string' ? input.subject : step.text, state: stepStates[String(input.status)] ?? step.state });
  } else return;
  tellSteps(course, out, [...course.steps.values()], parent);
}

/** Ends an act, and first what a helper leaves open below it. */
export function close(course: Course, out: AgentEvent[], id: string, state: State, output?: Output) {
  const running = course.acts.get(id);
  if (!running) return;
  closeOpen(course, out, (one) => one.parent === id);
  course.acts.delete(id);
  tellAct(out, id, running, state, output);
}

export const isBehind = (course: Course, id: string | undefined): boolean =>
  id !== undefined && (livesBehind(course.background, id) || isBehind(course, course.acts.get(id)?.parent));

export function closeOpen(course: Course, out: AgentEvent[], which: (running: Running) => boolean = () => true) {
  for (const [id, running] of [...course.acts]) {
    if (which(running) && !isBehind(course, id)) close(course, out, id, running.settled ? 'ok' : 'failed');
  }
}

/** The end of work behind the turn, told by its own news. */
export function taskOver(course: Course, out: AgentEvent[], message: TaskOver) {
  const id = course.background.tasks.get(message.task_id)?.toolId;
  const running = id === undefined ? undefined : course.acts.get(id);
  // What the turn waits for ends with its own result.
  if (!id || !running?.settled) return;
  const code = /exit code (\d+)/.exec(message.summary)?.[1];
  // The program closes the file of a command with a line of its own.
  const printed = message.output?.replace(/\n?\[exited with code \d+\]\n?$/, '');
  // Of a helper that was stopped the summary only says its title again.
  const report = message.status === 'stopped' ? '' : message.summary;
  // Of a call of a server Claude alone is told what it gave. Its name, which the summary says, would pass for that.
  const isUntold = running.name.startsWith('mcp__') && message.status === 'completed' && !printed;
  const output = isUntold ? { text: '' } : outputOf('', { content: running.act.kind === 'helper' ? report : (printed ?? message.summary) }, undefined);
  close(course, out, id, message.status === 'completed' ? 'ok' : 'failed', code === undefined ? output : { ...output, exitCode: Number(code) });
}
