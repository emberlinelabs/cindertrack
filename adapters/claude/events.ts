import type { SDKAssistantMessage, SDKMessage, SDKPartialAssistantMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';

import { seenInPieces, type AgentEvent } from '../../protocol/events.ts';
import { isFields } from './acts.ts';
import { itemsOf, newBackground, takeCrons, takeTask } from './background.ts';
import { call, close, closeOpen, isBehind, takeResults, taskOver, type UserMessage } from './calls.ts';
import type { Course, Heard, Speech, TaskOver } from './course.ts';
import { opening } from './early-note.ts';
import { house } from './folder.ts';
import { cacheLeft, context, count, fillWith, settleCost, settleTokens, tellContext, tokensOf } from './tokens.ts';
import { endsIt, howItEnded, limitsOf, newTurn, type Trouble } from './turn.ts';

const ofHouse = `mcp__${house}__`;

/** Turns what was heard into what is told. It changes `course` and nothing else, and asks no clock. */
export function read(course: Course, heard: Heard, now: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  if (heard.type !== 'system' || !heard.subtype.startsWith('task_')) {
    for (const id of course.left) if (!isBehind(course, id)) close(course, out, id, 'failed');
    course.left.clear();
  }
  hooksOver(course, out, heard);
  switch (heard.type) {
    case 'handed':
      course.waiting.set(heard.uuid, heard.message);
      // What waited at the end of the last turn makes the next one; this message then waits behind it.
      if (!course.turn && course.waiting.size === 1) begin(course, out, [heard.uuid]);
      break;
    case 'taken-back':
      course.waiting.delete(heard.uuid);
      break;
    case 'stop-asked':
      if (course.turn) course.turn.stopAsked = true;
      break;
    case 'gives-way':
      if (course.turn) course.turn.givesWay = true;
      break;
    case 'waits':
      takeCrons(course.background, heard.crons, now);
      break;
    case 'window':
      course.window = heard.size;
      if (heard.parts) fillWith(course, { parts: heard.parts, ...(heard.foldsAt !== undefined && { foldsAt: heard.foldsAt }) });
      tellContext(course, out);
      break;
    case 'gone':
      gone(course, out, heard);
      break;
    case 'stream_event':
      if (!heard.parent_tool_use_id) stream(course, out, heard, now);
      break;
    case 'assistant':
      assistant(course, out, heard);
      break;
    case 'user':
      user(course, out, heard);
      break;
    case 'result':
      result(course, out, heard);
      break;
    case 'active_goal':
      course.goalIsTold = true;
      out.push(
        heard.value
          ? {
              type: 'native-goal',
              text: heard.value.condition,
              state: heard.value.iterations ? 'checked' : 'set',
              stands: 'at-work',
              ...(heard.value.last_reason && { reason: heard.value.last_reason }),
            }
          : { type: 'native-goal', text: null },
      );
      break;
    case 'tool_progress':
      if (course.turn && heard.tool_use_id.startsWith(ofHook)) {
        const id = heard.tool_use_id.replace(/-heartbeat-\d+$/, '');
        call(course, out, id, `${heard.tool_name} hook`, {}, course.acts.get(heard.parent_tool_use_id ?? '')?.parent);
        course.acts.get(id)!.settled = true;
      }
      break;
    case 'rate_limit_event': {
      const limits = limitsOf(heard.rate_limit_info);
      if (course.turn) course.turn.refused = heard.rate_limit_info.status === 'rejected';
      if (limits.length > 0) out.push({ type: 'limits', limits });
      break;
    }
    case 'prompt_suggestion':
      if (heard.suggestion.trim()) out.push({ type: 'suggested', text: heard.suggestion.trim() });
      break;
    case 'conversation_reset':
      // What was used so far no longer counts in the sums, and the room is empty again.
      course.counted = new Map();
      course.contextUsed = 0;
      fillWith(course, null);
      setGoal(course, out, null);
      break;
    case 'system':
      system(course, out, heard, now);
  }
  tellBackground(course, out);
  return out;
}

const ofHook = 'hook-';
/**
 * Of a hook Claude only says, every 30 seconds, that it still runs. One that belongs to a call is over when that call runs itself or has its result; any
 * other when Claude goes on.
 */
function hooksOver(course: Course, out: AgentEvent[], heard: Heard) {
  const content = heard.type === 'user' && typeof heard.message.content !== 'string' ? heard.message.content : [];
  const goOn = heard.type === 'tool_progress' ? [heard.tool_use_id] : content.flatMap((block) => (block.type === 'tool_result' ? [block.tool_use_id] : []));
  const speaks = (heard.type === 'assistant' || heard.type === 'stream_event') && !heard.parent_tool_use_id;
  const calls = [...course.acts.keys(), ...course.quiet.keys()];
  const isOf = (id: string) => (call: string) => id.endsWith(`-${call}`);
  for (const id of calls) if (id.startsWith(ofHook) && (goOn.some(isOf(id)) || (speaks && !calls.some(isOf(id))))) close(course, out, id, 'ok');
}

function begin(course: Course, out: AgentEvent[], uuids: string[], woken?: string) {
  // A message that is sent again after a crash keeps its id; its new turn is another one.
  course.turn = newTurn(woken ?? uuids[0]!, woken !== undefined, uuids);
  out.push({ type: 'turn-began', turnId: course.turn.id, ...(woken !== undefined && { woken: true }) });
  for (const uuid of uuids) readByClaude(course, out, uuid);
}

/** From here on the message stands in the course, at the place where Claude read it. */
function readByClaude(course: Course, out: AgentEvent[], uuid: string) {
  const message = course.waiting.get(uuid);
  if (message) out.push({ type: 'words', itemId: message.id, who: 'person', full: message.text, ...(message.files.length > 0 && { files: message.files }) });
  course.waiting.delete(uuid);
  course.turn?.messages.add(uuid);
}

/** Claude speaks though nobody wrote: background work has woken it. Only now is that sure, for an `init` alone may come to nothing. */
function speaks(course: Course, out: AgentEvent[], uuid: string) {
  if (!course.turn) begin(course, out, [], uuid);
  course.turn!.spoke = true;
}

const parentOf = (message: { parent_tool_use_id: string | null }) => (message.parent_tool_use_id ? { parent: message.parent_tool_use_id } : {});

// ---- What Claude says

function stream(course: Course, out: AgentEvent[], { event, uuid }: SDKPartialAssistantMessage, now: number) {
  if (event.type === 'message_start') {
    speaks(course, out, uuid);
    if (course.isAsking) course.isAsking = false;
    dropHalves(course, out);
    course.reply = { id: event.message.id, at: now, model: event.message.model, usage: { ...event.message.usage }, blocks: new Map(), writes: new Map() };
    return;
  }
  const { reply } = course;
  if (!reply) return;
  if (event.type === 'content_block_start') {
    const type = { text: 'words', thinking: 'thought' }[event.content_block.type as string] as Speech | undefined;
    if (type) reply.blocks.set(event.index, { itemId: `${reply.id}/${event.index}`, type, told: false });
    const { content_block: block } = event;
    const tool = block.type === 'tool_use' && block.name.startsWith(ofHouse) ? block.name.slice(ofHouse.length) : '';
    if (block.type === 'tool_use' && seenInPieces.includes(tool)) reply.writes.set(event.index, { itemId: block.id, tool, length: 0 });
  } else if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
    const write = reply.writes.get(event.index);
    const { partial_json: add } = event.delta;
    if (!write || !add) return;
    out.push({ type: 'writing', itemId: write.itemId, tool: write.tool, at: write.length, add });
    write.length += add.length;
  } else if (event.type === 'content_block_delta') {
    const block = reply.blocks.get(event.index);
    const add = event.delta.type === 'text_delta' ? event.delta.text : event.delta.type === 'thinking_delta' ? event.delta.thinking : '';
    if (!block || !add) return;
    block.told = true;
    out.push(speech(block.type, block.itemId, { add }));
  } else if (event.type === 'message_delta') {
    if (course.turn) course.turn.answered = event.delta.stop_reason === 'end_turn';
    const known = Object.entries(event.usage ?? {}).filter(([, value]) => value !== null);
    const tokens = tokensOf({ ...reply.usage, ...Object.fromEntries(known) });
    count(course, reply.model, tokens);
    course.contextUsed = tokens.input + tokens.cacheRead + tokens.cacheWritten + tokens.output;
    course.contextTold = JSON.stringify(context(course));
    out.push({ type: 'used', model: reply.model, ...tokens, ...cacheLeft(course, reply.usage, now - reply.at), ...context(course) });
  }
}

const speech = (type: Speech, itemId: string, text: { add: string } | { full: string }): AgentEvent =>
  type === 'words' ? { type, itemId, who: 'agent', ...text } : { type, itemId, ...text };

/** A stream that broke is begun anew: what stands there of the first try is not an answer. An empty text means that it is gone. */
function dropHalves(course: Course, out: AgentEvent[]) {
  // What was written whole became an act, and nobody hears this any more.
  for (const { itemId, tool, length } of course.reply?.writes.values() ?? []) if (length > 0) out.push({ type: 'writing', itemId, tool, at: length, add: null });
  for (const block of course.reply?.blocks.values() ?? []) if (block.told) out.push(speech(block.type, block.itemId, { full: '' }));
  course.reply = null;
}

function assistant(course: Course, out: AgentEvent[], message: SDKAssistantMessage & { local_command_source?: string }) {
  const parent = parentOf(message);
  const isMain = !message.parent_tool_use_id;
  const { content, model } = message.message;
  for (const uuid of message.supersedes ?? []) takeBack(course, out, uuid);
  const text = content.map((block) => (block.type === 'text' ? block.text : '')).join('\n').trim();

  if (message.error || model === '<synthetic>') {
    // The program speaks here, not Claude.
    if (!isMain) return;
    if (message.error) {
      speaks(course, out, message.uuid);
      dropHalves(course, out);
      course.turn!.trouble = { code: message.error, text };
    } else if (text && text !== 'No response requested.') tellCommand(course, out, message.uuid, text);
    return;
  }
  if (isMain) speaks(course, out, message.uuid);
  for (const [at, block] of content.entries()) {
    if (block.type === 'text' || block.type === 'thinking') {
      const type = block.type === 'text' ? 'words' : 'thought';
      const full = block.type === 'text' ? block.text : block.thinking;
      const open = isMain ? [...(course.reply?.blocks ?? [])].find(([, one]) => one.type === type) : undefined;
      if (open) course.reply!.blocks.delete(open[0]);
      if (!full) continue;
      const itemId = open?.[1].itemId ?? (at ? `${message.uuid}/${at}` : message.uuid);
      if (isMain) course.made.set(message.uuid, [...(course.made.get(message.uuid) ?? []), { itemId, type }]);
      out.push({ ...speech(type, itemId, { full }), ...parent } as AgentEvent);
    } else if (block.type === 'tool_use') {
      for (const [index, { itemId }] of course.reply?.writes ?? []) if (itemId === block.id) course.reply!.writes.delete(index);
      call(course, out, block.id, block.name, isFields(block.input) ? block.input : {}, parent.parent);
    }
  }
}

/** What a command of Claude's own program printed, such as `/context`. */
function tellCommand(course: Course, out: AgentEvent[], itemId: string, text: string) {
  const set = /^Goal set: ([\s\S]+)$/.exec(text)?.[1];
  if (set !== undefined) setGoal(course, out, { text: set });
  else if (/^(Goal cleared|No goal set)/.test(text)) setGoal(course, out, null);
  out.push({ type: 'said', itemId, level: text.startsWith('Error:') ? 'warning' : 'info', text });
}

function takeBack(course: Course, out: AgentEvent[], uuid: string) {
  for (const { itemId, type } of course.made.get(uuid) ?? []) out.push(speech(type, itemId, { full: '' }));
  course.made.delete(uuid);
}

// ---- What the program tells

function user(course: Course, out: AgentEvent[], message: UserMessage & { goal_not_met?: boolean }) {
  const { content } = message.message;
  const blocks = typeof content === 'string' ? [] : content;
  takeResults(course, out, message);
  // The first that comes behind the line of a fold is its summary.
  const text = typeof content === 'string' ? content : blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
  if (course.folded && !message.parent_tool_use_id && (('isSynthetic' in message && message.isSynthetic) || text.startsWith(opening))) {
    const summary = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>\n?/g, '').trim();
    if (summary) out.push({ ...course.folded, summary });
    course.folded = null;
  }
  if ('isReplay' in message && message.uuid && course.waiting.has(message.uuid)) {
    if (course.turn) readByClaude(course, out, message.uuid);
    else begin(course, out, [message.uuid]);
  }
  if (message.goal_not_met && !course.goalIsTold && course.goal) {
    const text = blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
    const reason = text.slice(text.indexOf(`[${course.goal.text}]: `)).slice(course.goal.text.length + 4);
    out.push({ type: 'native-goal', text: course.goal.text, state: 'checked', stands: 'at-work', ...(reason && { reason }) });
  }
  // All other words of a "user" were written by the program: reminders, a skill, a helper's task, the mark of a stop.
}

function system(course: Course, out: AgentEvent[], message: Extract<SDKMessage, { type: 'system' }> | TaskOver, now: number) {
  switch (message.subtype) {
    case 'init': {
      const mine = (message as { user_message_uuids?: string[] }).user_message_uuids?.filter((uuid) => course.waiting.has(uuid)) ?? [];
      if (course.turn) for (const uuid of mine) readByClaude(course, out, uuid);
      else if (mine.length > 0) begin(course, out, mine);
      if (course.session === message.session_id && course.model === message.model) return;
      if (course.model !== message.model) course.window = null;
      course.session = message.session_id;
      course.model = message.model;
      out.push({ type: 'identity', agentSession: message.session_id, model: message.model });
      return;
    }
    case 'status':
      if (message.status === 'requesting') course.isAsking = true;
      if (message.status === 'compacting') out.push({ type: 'folding', on: true });
      if (message.compact_result === 'failed') {
        out.push({ type: 'folding', on: false });
        said(out, message.uuid, 'warning', message.compact_error ?? 'The context could not be compacted');
      }
      return;
    case 'compact_boundary':
      fillWith(course, null);
      course.folded = { type: 'folded', itemId: message.uuid, reason: message.compact_metadata.trigger === 'manual' ? 'person' : 'full' };
      out.push(course.folded);
      if (message.compact_metadata.post_tokens !== undefined) course.contextUsed = message.compact_metadata.post_tokens;
      tellContext(course, out);
      return;
    case 'api_retry': {
      const wait = Math.ceil(message.retry_delay_ms / 1000);
      const isBusy = ['overloaded', 'rate_limit', 'server_error'].includes(message.error);
      const why = isBusy ? 'Anthropic is busy' : message.error === 'unknown' ? 'No answer' : message.error;
      const text = `${why}: tries again in ${wait} s (${message.attempt} of ${message.max_retries})`;
      if (course.turn) said(out, `${course.turn.id}/retry`, 'info', text);
      return;
    }
    case 'local_command_output':
      tellCommand(course, out, message.uuid, message.content);
      return;
    case 'informational':
      if (message.level === 'warning') said(out, message.uuid, 'warning', message.content);
      return;
    case 'model_refusal_fallback':
      for (const uuid of message.retracted_message_uuids ?? []) takeBack(course, out, uuid);
      dropHalves(course, out);
      said(out, message.uuid, 'info', message.content);
      return;
    case 'session_writes_lost':
      said(out, message.uuid, 'warning', `The disk was full (${message.error_code}): going on with this chat later will lack a part of it`);
      return;
    case 'notification':
      if (message.key === 'stop-hook-error' && course.turn) course.turn.unchecked = true;
      return;
    case 'permission_denied':
      course.refused.add(message.tool_use_id);
      return;
    case 'background_tasks_changed':
      takeTask(course.background, message, now);
      for (const [id, running] of course.acts) if (running.settled && running.name !== 'steps' && !id.startsWith(ofHook) && !isBehind(course, id)) course.left.add(id);
      return;
    case 'task_started':
    case 'task_updated':
      takeTask(course.background, message, now);
      return;
    case 'task_notification':
      if (takeTask(course.background, message, now)) taskOver(course, out, message);
  }
}

const said = (out: AgentEvent[], itemId: string, level: 'info' | 'warning', text: string) => out.push({ type: 'said', itemId, level, text });

function tellBackground(course: Course, out: AgentEvent[]) {
  const items = itemsOf(course.background);
  const listed = JSON.stringify(items);
  if (listed === course.listed) return;
  course.listed = listed;
  const event: AgentEvent = { type: 'background', items };
  // The turn may only end once it is known what goes on behind it.
  const over = out.findIndex((one) => one.type === 'turn-over');
  if (over < 0) out.push(event);
  else out.splice(over, 0, event);
}

function setGoal(course: Course, out: AgentEvent[], goal: { text: string } | null) {
  if (course.goalIsTold || (!goal && course.goal === null)) return;
  course.goal = goal;
  out.push(goal ? { type: 'native-goal', text: goal.text, state: 'set', stands: 'at-work' } : { type: 'native-goal', text: null });
}

// ---- Ends

function result(course: Course, out: AgentEvent[], message: SDKResultMessage) {
  if (!course.turn || !endsIt(course.turn, message)) return;
  settleTokens(course, out, message);
  settleCost(course, out, message.total_cost_usd);
  // For the program one turn ends and the next begins with what waited. To the person it is one, in which their words were read at once; and the core
  // would hand those words over again after a turn that was stopped.
  if (course.turn.givesWay && !course.turn.stopAsked && course.waiting.size > 0 && message.terminal_reason?.startsWith('aborted_')) {
    closeOpen(course, out);
    course.reply = null;
    course.turn.givesWay = false;
    return;
  }
  const over = howItEnded(course.turn, message);
  // Without `active_goal` the end of a goal is only seen by this: the turn may end, and no check has said no since.
  if (over.how === 'done' && !course.turn.unchecked && !isWaiting(course)) setGoal(course, out, null);
  end(course, out, over);
}

/** Work behind the turn puts the check of a goal off. */
const isWaiting = (course: Course) => itemsOf(course.background).length > 0;

function end(course: Course, out: AgentEvent[], over: Pick<Extract<AgentEvent, { type: 'turn-over' }>, 'how' | 'error'>) {
  closeOpen(course, out);
  out.push({ type: 'turn-over', turnId: course.turn!.id, ...over });
  course.turn = null;
  course.reply = null;
  course.quiet.clear();
  course.made.clear();
}

function gone(course: Course, out: AgentEvent[], { closed, error }: { closed: boolean; error: Trouble | null }) {
  const isStopped = closed || course.turn?.stopAsked;
  course.background = newBackground();
  course.waiting.clear();
  // Another process, another sum.
  course.counted = null;
  tellBackground(course, out);
  for (const running of course.acts.values()) running.settled &&= running.name === 'steps';
  if (course.turn) {
    const why = course.turn.trouble ?? error;
    end(course, out, isStopped ? { how: 'stopped' } : why ? { how: 'failed', error: why } : { how: 'lost' });
  } else closeOpen(course, out);
}
