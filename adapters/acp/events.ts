import type { ContentBlock, SessionUpdate, ToolCallContent, ToolCallUpdate } from '@agentclientprotocol/sdk';

import type { Outgoing } from '../../protocol/commands.ts';
import { ContextSchema, type Act, type AgentEvent, type BackgroundItem, type Context, type Output } from '../../protocol/events.ts';
import { actOf, outputOf, stepsOf } from './acts.ts';
import { fieldsOf, type Aside, type Call, type Fields, type Profile } from './profile.ts';

/** Turns what an ACP agent tells into events. `follow` changes nothing it is given: a course and a happening make the next course. */

type Turn = Extract<AgentEvent, { type: 'turn-over' }>;
export type Used = Omit<Extract<AgentEvent, { type: 'used' }>, 'type' | 'context'>;
type News = Exclude<Turn['how'], 'lost'>;

interface Held {
  itemId: string;
  /** `quiet`: it was named, and nothing worth showing is known yet. */
  state: 'quiet' | 'running' | 'over';
  /** A command that the agent has to ask for first, as long as it has not: nobody knows yet whether it runs. */
  waits?: boolean;
  call: Call | null;
  act: Act;
  refused: boolean;
  parent?: string;
  /** What was told last, to tell nothing twice. */
  told: string;
}

export interface Course {
  /** Stands before every id: a chat goes on in a later run, and ids must never come twice. */
  readonly run: string;
  readonly count: number;
  readonly turn: { id: string; woken: boolean; refused: boolean; hears?: boolean } | null;
  /** The rows of text of this turn, and which kind came last, for each speaker. */
  readonly rows: ReadonlyMap<string, string>;
  readonly last: ReadonlyMap<string, string>;
  readonly calls: ReadonlyMap<string, Held>;
  readonly background: readonly (BackgroundItem & { pid?: number })[];
  /** The helper act that stands for a session of a helper. */
  readonly children: ReadonlyMap<string, string>;
  /** Helpers whose end was told before their call came back. */
  readonly finished: ReadonlySet<string>;
  readonly context: Context | null;
  /** A person asked for the context to be folded. */
  readonly folding: boolean;
  /** What the agent has told so far of what it will still know after that. */
  readonly summary: string;
  /** What was told as used while no turn was open: it counts with the next one. */
  readonly late: readonly Extract<AgentEvent, { type: 'used' }>[];
}

export type Happening =
  | { type: 'begin'; person?: Outgoing; folding?: boolean }
  | { type: 'person'; message: Outgoing }
  /** `asksFirst`: no command runs now that was not asked for. */
  | { type: 'update'; update: SessionUpdate; at: number; asksFirst?: boolean }
  /** What waited has not been asked for, so it runs. */
  | { type: 'unasked' }
  /** A request spoke of this call: what it says fills up what is known. */
  | { type: 'named'; call: ToolCallUpdate; at: number }
  /** `hears`: the person's words with the no, which the agent goes on with. */
  | { type: 'refused'; callId: string; hears?: boolean }
  | { type: 'aside'; aside: Aside; at: number }
  | { type: 'ended'; backgroundId: string }
  | { type: 'over'; how: News; error?: Turn['error']; used?: Used };

export const newCourse = (run: string): Course => ({
  run, count: 0, turn: null, rows: new Map(), last: new Map(), calls: new Map(), background: [], children: new Map(), finished: new Set(), context: null, folding: false, summary: '', late: [],
});

export const isWorking = (course: Course) => [...course.calls.values()].some((held) => held.state !== 'over' && !isBehind(course, held));

const isBehind = (course: Course, held: Held): boolean =>
  course.background.some((item) => item.itemId === held.itemId || (held.parent !== undefined && item.itemId === held.parent));

const silent: ReadonlySet<string> = new Set([
  'user_message_chunk', 'available_commands_update', 'current_mode_update', 'config_option_update', 'plan_removed',
]);

export function follow(before: Course, happening: Happening, profile: Profile): [Course, AgentEvent[]] {
  let course = before;
  const events: AgentEvent[] = [];
  const set = (change: Partial<Course>) => (course = { ...course, ...change });
  const id = (sign: string) => `${course.run}-${sign}${set({ count: course.count + 1 }).count}`;

  const hold = (key: string, held: Held) => set({ calls: new Map(course.calls).set(key, held) });
  const tellBackground = (items: Course['background']) => {
    set({ background: items });
    events.push({ type: 'background', items: items.map(({ pid: _, ...item }) => item) });
  };
  const begin = (woken: boolean) => {
    set({ turn: { id: id('t'), woken, refused: false }, rows: new Map(), last: new Map() });
    events.push({ type: 'turn-began', turnId: course.turn!.id, ...(woken && { woken }) }, ...course.late);
    if (course.late.length) set({ late: [] });
  };
  const person = ({ id: itemId, text, files }: Outgoing) => {
    events.push({ type: 'words', itemId, who: 'person', full: text, ...(files.length && { files }) });
  };
  /** What comes with no turn open was begun by the agent itself. A helper's work belongs to its own act and needs none. */
  const needTurn = (parent: string | undefined) => {
    if (!course.turn && !parent) begin(true);
  };

  const tellAct = (key: string, held: Held, state: Extract<AgentEvent, { type: 'act' }>['state'], output?: Output) => {
    const told = JSON.stringify([held.act, state, output]);
    if (told !== held.told) {
      events.push({ type: 'act', itemId: held.itemId, act: held.act, state, ...(output && { output }), ...(held.parent && { parent: held.parent }) });
    }
    hold(key, { ...held, state: state === 'running' ? 'running' : 'over', waits: false, told });
  };
  /** A no to one command is a no to those that waited behind it: some agents give up all of them. */
  const wasRefused = (held: Held) => held.refused || (held.waits === true && course.turn?.refused === true);
  const outputFor = (held: Held, running: boolean) => (held.call ? outputOf(held.call, running, profile) : undefined);

  /** The act a helper's session belongs to. It is found by the call that began it, by its title, or it is the last one that has none yet. */
  const parentOf = (session: string, title?: string, callId?: string): string => {
    // Some name the call itself that began the helper.
    const known = course.children.get(session) ?? course.calls.get(session)?.itemId;
    if (known) return known;
    const taken = new Set(course.children.values());
    const helpers = [...course.calls.values()].filter((held) => held.act.kind === 'helper' && held.state !== 'over' && !taken.has(held.itemId));
    const found = (callId === undefined ? undefined : course.calls.get(callId)) ?? helpers.findLast((held) => held.act.kind === 'helper' && held.act.title === title) ?? helpers.at(-1);
    if (!found) return session;
    set({ children: new Map(course.children).set(session, found.itemId) });
    return found.itemId;
  };

  const write = (type: 'words' | 'thought', update: Extract<SessionUpdate, { sessionUpdate: 'agent_message_chunk' }>, parent?: string) => {
    const add = textOf(update.content);
    if (!add) return;
    needTurn(parent);
    const speaker = parent ?? '';
    const kind = `${speaker} ${type}`;
    const key = update.messageId ? `${kind} ${update.messageId}` : kind;
    let itemId = course.rows.get(key);
    // Without a name for the message, whatever came between ends it.
    if (!itemId || (!update.messageId && course.last.get(speaker) !== key)) {
      itemId = id('w');
      set({ rows: new Map(course.rows).set(key, itemId) });
    }
    if (course.last.get(speaker) !== key) set({ last: new Map(course.last).set(speaker, key) });
    if (type === 'words' && !parent && course.turn?.refused) set({ turn: { ...course.turn, refused: false } });
    events.push(type === 'words' ? { type, itemId, who: 'agent', add, ...(parent && { parent }) } : { type, itemId, add, ...(parent && { parent }) });
  };

  const folded = (reason: 'person' | 'full', summary = '') => {
    events.push({ type: 'folded', itemId: id('f'), reason, ...(summary && { summary }), ...(profile.foldsSilently && { blurs: true }) });
    if (profile.foldsSilently) set({ context: null });
  };

  const asksFirst = happening.type === 'update' && happening.asksFirst === true;
  const call = (update: ToolCallUpdate, isNews: boolean, at: number, parent?: string, isCall = false) => {
    const { toolCallId: key } = update;
    const ended = update.status === 'completed' || update.status === 'failed';
    let held = course.calls.get(key);
    // The model makes the ids up, and some begin to count again with every answer.
    if (held?.state === 'over') {
      if (!isCall || ended) return;
      held = undefined;
    }
    needTurn(parent);
    set({ last: new Map(course.last).set(parent ?? '', 'call') });
    const known = held?.call ?? emptyCall(key);
    const filled = fill(known, update);
    // A request can name fewer fields than the call had.
    if (!isNews) filled.input = { ...known.input, ...filled.input };
    held = {
      itemId: held?.itemId ?? id('a'), state: held?.state ?? 'quiet', refused: held?.refused ?? false, waits: held?.waits ?? false, told: held?.told ?? '',
      ...((held?.parent ?? parent) && { parent: held?.parent ?? parent }), call: filled, act: actOf(filled, profile),
    };
    if (!isNews) return tellAct(key, held, 'running', outputFor(held, true));
    const isBare = !Object.keys(filled.input).some((name) => name !== 'cwd') && !filled.text && !filled.diffs.length;
    if (!ended && update.status !== 'in_progress' && held.state === 'quiet' && isBare) return void hold(key, held);
    if (!ended && asksFirst && held.state === 'quiet' && held.act.kind === 'run' && !filled.text) return void hold(key, { ...held, waits: true });
    if (!ended) return tellAct(key, held, 'running', outputFor(held, true));

    const goesOn = update.status === 'completed' ? profile.background?.(filled) : null;
    if (goesOn && !course.finished.has(goesOn.id)) {
      const title = held.act.kind === 'helper' ? held.act.title : held.act.kind === 'run' ? held.act.command : (filled.title ?? key);
      const item = { id: goesOn.id, kind: goesOn.kind, title, since: at, canStop: goesOn.kind === 'command', itemId: held.itemId, ...(held.parent && { within: held.parent }), ...(goesOn.pid !== undefined && { pid: goesOn.pid }) };
      if (goesOn.kind === 'helper') {
        // Its act stays open until the helper is done, and so does what the helper does.
        set({ children: new Map(course.children).set(goesOn.id, held.itemId) });
        tellAct(key, held, 'running');
      } else tellAct(key, held, 'ok', outputFor(held, false));
      return tellBackground([...course.background.filter((one) => one.id !== item.id), item]);
    }
    tellAct(key, held, update.status === 'completed' ? 'ok' : wasRefused(held) ? 'refused' : 'failed', outputFor(held, false));
    if (course.background.some((one) => one.holdsTurn && one.id === key)) tellBackground(course.background.filter((one) => one.id !== key));
    const goal = update.status === 'completed' && profile.goalIn?.(filled);
    if (goal) events.push(goal);
  };

  const leaveBehind = (at: number) => {
    const left = [...course.calls].flatMap(([key, held]) => (held.state === 'running' && held.call && !held.parent && !isBehind(course, held) ? [{ key, ...held }] : []));
    // Whose processes are whose cannot be told of those that went there together.
    if (left.length) tellBackground([...course.background, ...left.map(({ key, act, itemId, call }) => ({
      id: key, kind: act.kind === 'run' ? 'command' as const : 'other' as const, title: act.kind === 'run' ? act.command : (call!.title ?? key), since: at, canStop: act.kind === 'run' && left.length === 1, holdsTurn: true as const, itemId,
    }))]);
  };

  const endChild = (itemId: string, state: 'ok' | 'failed') => {
    for (const [key, held] of course.calls) {
      if (held.state === 'over') continue;
      if (held.parent === itemId) tellAct(key, held, held.refused ? 'refused' : 'failed', outputFor(held, false));
    }
    for (const [key, held] of course.calls) if (held.itemId === itemId && held.state !== 'over') tellAct(key, held, state);
  };

  const aside = (told: Aside, at: number) => {
    if (told.type === 'native-goal' || told.type === 'limits') return void events.push(told);
    if (told.type === 'used') return course.turn ? void events.push(told) : void set({ late: [...course.late, { ...told, aside: true }] });
    if (told.type === 'update') return take(told.update, at);
    if (told.type === 'said') {
      const key = `said ${told.key}`;
      const itemId = course.rows.get(key) ?? id('s');
      set({ rows: new Map(course.rows).set(key, itemId) });
      return void events.push({ type: 'said', itemId, level: told.level, text: told.text });
    }
    const itemId = parentOf(told.session, told.title, told.callId);
    const listed = course.background.some((item) => item.id === told.session);
    const finished = new Set(course.finished);
    if (told.state !== 'working') {
      set({ finished: finished.add(told.session) });
      if (!listed) return;
      endChild(itemId, told.state);
      return tellBackground(course.background.filter((item) => item.id !== told.session));
    }
    finished.delete(told.session);
    set({ finished });
    // Its first round is listed when its call comes back. A later one begins without a call.
    const isLater = [...course.calls.values()].some((held) => held.itemId === itemId && held.state === 'over');
    if (!listed && isLater) tellBackground([...course.background, { id: told.session, kind: 'helper', title: told.title, since: at, canStop: false, itemId }]);
  };

  const plan = (entries: unknown[], parent?: string) => {
    needTurn(parent);
    const key = `plan ${parent ?? ''}`;
    const before = course.calls.get(key);
    const held = before && before.state !== 'over' ? before : { itemId: id('a'), state: 'quiet' as const, call: null, refused: false, told: '', ...(parent && { parent }) };
    tellAct(key, { ...held, act: { kind: 'plan', steps: stepsOf(entries) } }, 'running');
  };

  const take = (update: SessionUpdate, at: number) => {
    const meta = fieldsOf(update._meta);
    const child = profile.childOf?.(meta) ?? null;
    const parent = child === null ? undefined : parentOf(child);
    if (silent.has(update.sessionUpdate)) return;
    if (update.sessionUpdate === 'agent_message_chunk') return write('words', update, parent);
    if (update.sessionUpdate === 'agent_thought_chunk') return write('thought', { ...update, sessionUpdate: 'agent_message_chunk' }, parent);
    if (update.sessionUpdate === 'tool_call') return call(update, true, at, parent, true);
    if (update.sessionUpdate === 'tool_call_update') return call(update, true, at, parent);
    if (update.sessionUpdate === 'plan') return plan(update.entries, parent);
    if (update.sessionUpdate === 'session_info_update') {
      for (const one of profile.aside?.(meta) ?? []) aside(one, at);
      return;
    }
    if (update.sessionUpdate === 'usage_update') {
      if (!parent && profile.endsAnswer?.(meta)) leaveBehind(at);
      const size = update.size || course.context?.size;
      // 0 is what an agent says before it knows.
      if (!update.used || !size || (update.used === course.context?.used && size === course.context.size)) return;
      // Only a profile that reads it out of its own agent puts it there.
      const parts = ContextSchema.shape.parts.safeParse(meta.parts).data;
      set({ context: { used: update.used, size, ...(parts && { parts }) } });
      if (course.turn) events.push({ type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output: 0, context: course.context! });
      return;
    }
    if (update.sessionUpdate === 'compaction_summary_chunk') return void set({ summary: course.summary + textOf(update.content) });
    if (update.sessionUpdate === 'compaction_update') {
      const summary = update.summary?.map(textOf).join('') ?? course.summary;
      set({ summary: update.status === 'in_progress' ? summary : '' });
      if (update.status !== 'completed') events.push({ type: 'folding', on: update.status === 'in_progress' });
      if (update.status === 'completed') {
        folded(course.folding ? 'person' : 'full', summary);
        set({ folding: false });
      }
      if (update.status === 'failed') events.push({ type: 'said', itemId: id('s'), level: 'warning', text: update.error ?? 'The context could not be compacted' });
      return;
    }
    // A newer agent tells something this version does not know. It is shown, and the turn goes on.
    needTurn(parent);
    const { sessionUpdate, ...input } = update as { sessionUpdate: string } & Fields;
    events.push({ type: 'act', itemId: id('a'), act: { kind: 'other', name: String(sessionUpdate), input }, state: 'ok', ...(parent && { parent }) });
  };

  const over = (how: News, error?: Turn['error'], used?: Used) => {
    if (!course.turn) return;
    if (course.background.some((one) => one.holdsTurn)) tellBackground(course.background.filter((one) => !one.holdsTurn));
    for (const [key, held] of course.calls) {
      if (held.state === 'over' || isBehind(course, held)) continue;
      if (held.act.kind === 'plan' && !held.call) tellAct(key, held, 'ok');
      else {
        const output = outputFor(held, false) ?? (how === 'done' && !wasRefused(held) ? { text: 'The agent never said how this ended.' } : undefined);
        tellAct(key, held, wasRefused(held) ? 'refused' : 'failed', output);
      }
    }
    // Only its id is still needed, to know late news of it.
    set({ calls: new Map([...course.calls].map(([key, held]) => [key, held.state === 'over' ? { ...held, call: null, told: '' } : held])) });
    if (used) events.push({ type: 'used', ...used, ...(course.context && { context: course.context }) });
    // Words or an act mean that it took the order for a message.
    if (course.folding && profile.foldsSilently && how === 'done' && course.last.size === 0) folded('person');
    if (how === 'done' && course.turn.refused && !course.turn.hears) {
      events.push({ type: 'said', itemId: id('s'), level: 'info', text: `${profile.label} stopped at your refusal.` });
    }
    events.push({ type: 'turn-over', turnId: course.turn.id, how, ...(error && { error }) });
    set({ turn: null, folding: false });
  };

  if (happening.type === 'begin') {
    begin(false);
    if (happening.folding) set({ folding: true });
    if (happening.folding && profile.foldsSilently) events.push({ type: 'folding', on: true });
    if (happening.person) person(happening.person);
  } else if (happening.type === 'person') person(happening.message);
  else if (happening.type === 'update') take(happening.update, happening.at);
  else if (happening.type === 'named') {
    const child = profile.childOf?.(fieldsOf(happening.call._meta)) ?? null;
    call(happening.call, false, happening.at, child === null ? undefined : parentOf(child));
  } else if (happening.type === 'refused') {
    const held = course.calls.get(happening.callId);
    if (held && held.state !== 'over') hold(happening.callId, { ...held, refused: true });
    if (course.turn && !held?.parent) set({ turn: { ...course.turn, refused: true, hears: happening.hears } });
  } else if (happening.type === 'aside') aside(happening.aside, happening.at);
  else if (happening.type === 'unasked') {
    for (const [key, held] of course.calls) if (held.waits) tellAct(key, held, 'running', outputFor(held, true));
  }
  else if (happening.type === 'ended') {
    const item = course.background.find((one) => one.id === happening.backgroundId);
    if (item?.kind === 'helper' && item.itemId) endChild(item.itemId, 'failed');
    if (item) tellBackground(course.background.filter((one) => one !== item));
  } else over(happening.how, happening.error, happening.used);
  return [course, events];
}

const textOf = (block: ContentBlock): string => (block.type === 'text' ? block.text : `[${block.type}]`);

const emptyCall = (id: string): Call => ({ id, name: null, title: null, kind: null, input: {}, places: [], diffs: [], text: '', terminals: [], output: undefined });

/** An update holds only what changed, and some agents send empty fields for "as before". */
function fill(call: Call, update: ToolCallUpdate): Call {
  const input = fieldsOf(update.rawInput ?? (update as Fields).args);
  const parts: ToolCallContent[] = update.content ?? [];
  const terminals = parts.flatMap((part) => (part.type === 'terminal' ? part.terminalId : []));
  const diffs = parts.filter((part) => part.type === 'diff');
  const text = parts.flatMap((part) => (part.type === 'content' ? textOf(part.content) : [])).join('\n');
  return {
    ...call,
    name: update.name ?? call.name,
    title: update.title ?? call.title,
    kind: update.kind ?? call.kind,
    input: Object.keys(input).length ? input : call.input,
    places: update.locations?.length ? update.locations.map((place) => place.path) : call.places,
    diffs: diffs.length ? diffs : call.diffs,
    text: text || call.text,
    terminals: terminals.length ? terminals : call.terminals,
    output: update.rawOutput ?? call.output,
  };
}
