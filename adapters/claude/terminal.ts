import type { CanUseTool, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { atWork, didNotStop, draftLeft, endedEarly, tooOld, wouldClose } from '../beside.ts';
import { bringsOf, leftOut, mayLoad, rowIds } from '../brings.ts';
import type { Beside, LiveAgent } from '../contract.ts';
import { pictureOf } from '../pictures.ts';
import { printedOf } from '../printed.ts';
import { signal } from '../processes.ts';
import { isFields } from './acts.ts';
import { createAsks, trouble } from './asks.ts';
import { environmentFor } from './environment.ts';
import { endLeftovers, folderOf } from './folder.ts';
import { models } from './models.ts';
import { homeOf } from './outside.ts';
import { claudePlaces } from './places.ts';
import { effortOf, gateOf, modes, permissionIn } from './settings.ts';
import type { Heard } from './course.ts';
import { boxOf } from './terminal-box.ts';
import { bare, courseOf } from './terminal-course.ts';
import { openHooks, type HookInput } from './terminal-hooks.ts';
import { launchOf } from './terminal-launch.ts';

/**
 * A chat whose Claude is its own program in the terminal beside it (`Abilities.sharesTerminal`). There is no other process of it: words of the chat go into the
 * box of that program (`terminal-box.ts`), what happens is read from the file it writes (`terminal-course.ts`), and its hooks say the rest.
 */

const lookEvery = 100;
const readyWithin = 20_000;
/** A question that Claude asks us too is told by a hook in the same moment. What stays without one can only be seen over there. */
const ownQuestionAfter = 1_000;
/** So long after Enter a message that nothing tells of is one: a command such as `/config`. */
const silentAfter = 2_000;
const startsWithin = 1_000;
const heard = ['UserPromptSubmit', 'MessageDisplay', 'PreToolUse', 'PermissionRequest', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd', 'PreCompact', 'PostCompact', 'ConfigChange'] as const;
/** Claude's program closes itself on these. */
const closing = new Set(['exit', 'quit', ':q', ':q!', ':wq', ':wq!']);
/** When a call of a subagent is over nothing says. So many of them are kept, to know which one a question is about. */
const callsOfHelpers = 50;

interface Standing { pid: number; sessionId: string; status?: string }

/** Pictures go by their path, as when one is dragged into the terminal. */
function wordsFor({ text, files }: Outgoing): string {
  const pictures = files.filter((file) => pictureOf(file) !== null);
  const others = files.filter((file) => !pictures.includes(file));
  const words = [text, others.map(({ path }) => path).join('\n'), pictures.map(({ path }) => `@"${path}"`).join(' ')].filter(Boolean).join('\n\n');
  if (!words) throw trouble('empty', 'There is nothing in this message');
  if (closing.has(words.trim())) throw wouldClose('Claude');
  return words;
}

export async function openInTerminal(start: StartInput, pass: (event: AgentEvent) => void, beside: Beside): Promise<LiveAgent> {
  if (!fs.statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (!start.resume) throw trouble('no-session', 'The agent has no session here yet. Send it a message first, then open its terminal.');
  const folder = folderOf(start);
  const layers = start.layers !== undefined && { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: String(start.layers) };
  const environment = { ...environmentFor(start.environment), CLAUDE_CODE_TMPDIR: folder, ...layers };
  const sessions = path.join(homeOf(environment), 'sessions');
  endLeftovers(folder);

  const options: AgentOptions = { ...start.options };
  let beforePlan: Permission = options.permission === 'plan' ? 'ask' : options.permission;
  let session = start.resume.agentSession;
  let ahead = [start.prefaceTold === false && start.preface, start.told].filter(Boolean).join('\n\n');
  let standing: Standing | null = null;
  let isClosed = false;
  /** From the first moment of closing: the farewell takes a while, and nothing is to be begun meanwhile. */
  let closing: Promise<void> | null = null;
  /** Its program is being begun anew. */
  let isChanging = false;
  /** Another conversation is open over there. */
  let hasLeft = false;
  let model: string | null = null;
  let effort: string | null = null;
  const calledOff = new Set<string | null>();
  let askedAlone: { since: number; isSaid: boolean } | null = null;

  const tell = (event: AgentEvent) => { if (!isClosed) pass(event); };
  const say = (level: 'info' | 'warning', text: string) => void course.tell({ type: 'said', itemId: newId(), level, text });

  // ---- What it asks

  const agreed = [...(start.agreed ?? [])];
  const brought = () => bringsOf(claudePlaces, start.folder, { home: start.environment.HOME ?? os.homedir(), environment: start.environment });
  let isBare = false;
  const isClosedTo = [...(start.closed ?? [])];
  /** Told in turn with what the file says, so that a question stands behind the call it is about. */
  const asks = createAsks({ isFenced: () => false, takenOut: async () => [], folder: start.folder, agreed: start.agreed, keeps: () => !['read', 'plan'].includes(options.permission), isBare: () => isBare, onProject: (rows) => agreed.push(...rows.flatMap((row) => rowIds('claude', row))), tell: (event) => void course.tell(event), isJudged: () => options.permission === 'auto', helperNamed: (name) => name });
  const gate = gateOf(start, { options, isInFence: () => false, isClosedTo });
  /** Calls that are about to run, by their ids: a question over there does not say which one it is about. */
  const calls = new Map<string, { print: string; over: AbortController; /** Null: nothing was asked about it yet. */ askedAt: number | null; /** Of a subagent: its question stands only in the chat, for Claude shows it once our hook has no answer. */ isHelpers: boolean }>();
  /** What Claude has asked at its own box is over there. A call behind it is asked about in its turn. */
  const answeredThere = (before = Infinity) => { for (const { over, askedAt, isHelpers } of calls.values()) if (!isHelpers && askedAt !== null && askedAt < before) over.abort(); };
  const printOf = (tool: unknown, input: unknown) => JSON.stringify([tool, input]);

  const course = courseOf({ tell, onResults(ids) {
    for (const id of ids) {
      // Answered over there, if it was asked about.
      calls.get(id)?.over.abort();
      calls.delete(id);
    }
  } });

  async function permission(input: HookInput, gone: AbortSignal): Promise<object> {
    const { tool_name: tool, permission_suggestions: suggestions } = input;
    const given = isFields(input.tool_input) ? input.tool_input : {};
    const print = printOf(tool, given);
    const isHelpers = input.agent_id !== undefined;
    const [id, call] = [...calls].findLast(([, one]) => one.print === print && one.isHelpers === isHelpers && one.askedAt === null) ?? [`call-${newId()}`, { print, over: new AbortController(), askedAt: null, isHelpers }];
    call.askedAt = Date.now();
    calls.set(id, call);
    // The lines of a subagent stand in a file of its own.
    if (!isHelpers) await course.untilCalled(id);
    const result = await asks.canUseTool(String(tool), given, { signal: AbortSignal.any([gone, call.over.signal]), toolUseID: id, requestId: newId(), suggestions: suggestions as PermissionUpdate[], ...(input.agent_id !== undefined && { agentID: String(input.agent_type ?? input.agent_id) }) } as Parameters<CanUseTool>[2]);
    if (isHelpers) calls.delete(id);
    if (!result || call.over.signal.aborted) return {};
    if (result.behavior === 'deny') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: result.message, ...(result.interrupt && { interrupt: true }) } } };
    // Agreed to without naming a mode, Claude goes on in one that changes files without asking.
    const mode = tool === 'ExitPlanMode' && [{ type: 'setMode', mode: modes[beforePlan], destination: 'session' }];
    const updates = [...(result.updatedPermissions ?? []), ...(mode || [])];
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: result.updatedInput ?? given, ...(updates.length > 0 && { updatedPermissions: updates }) } } };
  }

  // ---- What it tells

  function see(input: HookInput): void {
    const mode = input.permission_mode as string | undefined;
    // The plan was agreed to. Of two permissions with one mode it is the one from before.
    const permission = options.permission === 'plan' && mode === modes[beforePlan] ? beforePlan : permissionIn(mode, options.permission);
    if (permission) {
      options.permission = permission;
      if (permission !== 'plan') beforePlan = permission;
      void course.tell({ type: 'options', permission });
    }
    const size = (input.context_window as { context_window_size?: number } | undefined)?.context_window_size;
    if (size) void course.hear({ type: 'window', size });
    const now = { model: input.model as string | undefined, effort: (input.effort as { level?: string } | undefined)?.level };
    if (now.model) {
      const isFirst = model === null;
      if (now.model !== model) void course.tell({ type: 'identity', agentSession: session, model: now.model });
      // The first word is what it was begun with, by whatever name.
      if (!isFirst && now.model !== model) void chosenThere(now.model);
      model = now.model;
    }
    if (now.effort) {
      if (effort !== null && now.effort !== effort) {
        options.effort = now.effort;
        void course.tell({ type: 'options', effort: now.effort });
      }
      effort = now.effort;
    }
  }
  /** The list of models has it under a shorter name. */
  async function chosenThere(id: string): Promise<void> {
    const list = await models(start.environment).catch(() => []);
    options.model = list.find((one) => one.runsAs === id)?.id ?? id;
    void course.tell({ type: 'options', model: options.model });
  }

  let prompts = 0;
  const hooks = await openHooks(async (input, gone) => {
    // What this chat may not do, its program may not do in another conversation either.
    const refused = input.hook_event_name === 'PreToolUse' ? gate(String(input.tool_name), input.tool_input) : null;
    if (input.session_id !== session && !isOfNext(input)) return refused ?? {};
    if (!input.agent_id) see(input);
    switch (input.hook_event_name) {
      case 'UserPromptSubmit': {
        prompts++;
        const more = ahead;
        ahead = '';
        void course.look();
        return more ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: more } } : {};
      }
      case 'MessageDisplay':
        if (!input.agent_id && typeof input.delta === 'string' && input.delta) void course.grows(String(input.message_id), input.delta);
        return {};
      case 'PreToolUse': {
        if (typeof input.tool_use_id === 'string') calls.set(input.tool_use_id, { print: printOf(input.tool_name, input.tool_input), over: new AbortController(), askedAt: null, isHelpers: input.agent_id !== undefined });
        for (const [id] of [...calls].filter(([, one]) => one.isHelpers && one.askedAt === null).slice(0, -callsOfHelpers)) calls.delete(id);
        return refused ?? {};
      }
      case 'PermissionRequest':
        return permission(input, gone);
      case 'Stop':
      case 'StopFailure': {
        const tasks = (input.background_tasks ?? []) as { id: string; type: string; description: string }[];
        const kinds: Record<string, string> = { shell: 'local_bash', agent: 'local_agent', subagent: 'local_agent' };
        void course.behind({ type: 'system', subtype: 'background_tasks_changed', tasks: tasks.map(({ id, type, description }) => ({ task_id: id, task_type: kinds[type] ?? type, description })) } as unknown as Heard);
        void course.hear({ type: 'waits', crons: (input.session_crons ?? []) as [] });
        void course.over({ last: String(input.last_assistant_message ?? '') });
        return {};
      }
      case 'Interrupt':
        answeredThere();
        void course.over({ isStopped: true });
        return {};
      case 'PreCompact':
        void course.tell({ type: 'folding', on: true });
        return {};
      case 'PostCompact':
        // The preface went with the talk; a summary leaves it out as well.
        ahead ||= start.preface ?? '';
        if (input.trigger === 'manual') void course.over();
        return {};
      case 'ConfigChange': {
        const { source } = input;
        if (source === 'user_settings' || source === 'policy_settings' || mayLoad(brought(), agreed)) return {};
        return { decision: 'block', reason: 'Nobody has agreed to what this folder brings along now.' };
      }
      case 'SessionEnd':
        if (input.reason === 'clear') isClearing = true;
        return {};
    }
    return {};
  });

  // ---- Which conversation is open over there

  let isClearing = false;
  /** After `/clear` it is another session and the same chat, from its first words on: before them it has no file. After `/resume` it is another chat. */
  function isOfNext(input: HookInput): boolean {
    if (!isClearing || typeof input.transcript_path !== 'string') return false;
    isClearing = false;
    session = input.session_id;
    model = null;
    ahead ||= start.preface ?? '';
    void course.over();
    void course.hear({ type: 'conversation_reset' } as Heard);
    void course.tell({ type: 'identity', agentSession: session });
    void course.follow(input.transcript_path, true);
    return true;
  }
  const fileOf = (id: string): string => {
    const projects = path.join(homeOf(environment), 'projects');
    const files = (fs.existsSync(projects) ? fs.readdirSync(projects) : []).map((project) => path.join(projects, project, `${id}.jsonl`)).filter((file) => fs.existsSync(file));
    // The copy of a chat that went on in another folder may have stayed behind.
    return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? '';
  };

  /** Each running Claude says in a file of its own how it stands. */
  function lookAtStanding(): void {
    const read = (name: string): Standing | null => {
      try {
        return JSON.parse(fs.readFileSync(path.join(sessions, name), 'utf8'));
      } catch {
        // Gone, or just being written.
        return null;
      }
    };
    if (standing) standing = read(`${standing.pid}.json`) ?? (signal(standing.pid, 0) ? standing : null);
    else standing = (fs.existsSync(sessions) ? fs.readdirSync(sessions) : []).filter((name) => /^\d+\.json$/.test(name)).map(read).find((one) => one?.sessionId === session && signal(one.pid, 0)) ?? null;
    if (!standing) return;
    if (standing.sessionId === session || isClearing) hasLeft = false;
    else if (!hasLeft) {
      hasLeft = true;
      void course.over();
      say('warning', 'The terminal has gone on to another conversation. What is said there does not come into this chat. Close the terminal and open it again to have this one back.');
    }
  }
  /** Looks now: between two looks a question may have opened, and the next key would answer it. */
  function isAsking(): boolean {
    lookAtStanding();
    return standing?.status === 'waiting';
  }
  /** So many looks in a row it has asked nothing: between two questions there is one such moment. */
  let quietLooks = 0;
  /** When it was last seen to ask. What our hook heard of since is another question. */
  let askedLast = 0;
  let hasAsked = false;
  /** A menu, a form of a server, a sign-in: nothing of ours can show it. */
  function lookAtQuestions(): void {
    const isAsked = isAsking();
    if (isAsked) [quietLooks, hasAsked, askedLast] = [0, true, Date.now()];
    // Its result says so as well, but that of a long command comes late.
    else if (hasAsked && ++quietLooks > 2) {
      hasAsked = false;
      answeredThere(askedLast);
    }
    if (!isAsked || asks.isOpen()) return void (askedAlone = null);
    askedAlone ??= { since: Date.now(), isSaid: false };
    if (askedAlone.isSaid || Date.now() - askedAlone.since < ownQuestionAfter) return;
    askedAlone.isSaid = true;
    say('info', 'The agent asks something that only its own program can show. Answer it in the terminal.');
  }
  const timer = setInterval(() => {
    lookAtQuestions();
    box.look();
    void course.look();
  }, lookEvery);

  // ---- The program

  const spaceless = /\s/.test(folder) ? fs.mkdtempSync('/tmp/cindertrack-') : null;
  const box = boxOf({
    folder: spaceless ?? path.join(folder, 'box'),
    press: (keys) => beside.press(keys),
    hold: (how) => beside.hold(how),
    isAsking,
    async untilFree(messageId) {
      for (; !isClosed; await pause(20)) {
        if (calledOff.delete(messageId)) return false;
        if (hasLeft) throw trouble('not-taken', 'Something else is open in the terminal. Close it there and send the message again.');
        if (!isAsking() && standing && !isChanging) return true;
      }
      throw trouble('agent-gone', 'This chat is closed');
    },
  });

  function run(): Parameters<Beside['show']>[0] {
    const its = brought();
    isBare = !mayLoad(its, agreed);
    if (isBare) say('info', leftOut('Claude', its.map(({ file }) => file)));
    return launchOf(start, { options, session, folder, environment, isBare, isClosedTo, hooks: { url: hooks.url, settings: hooks.settings(heard) }, more: { ...layers, ...box.environment(start.environment) } });
  }

  /** Rejects when it could not be begun. That it asks something first, such as whether to trust the folder, is said, and it comes when that is answered. */
  async function show(): Promise<void> {
    standing = null;
    let failed: Error | null = null;
    let isOver = false;
    void beside.show(run()).catch((error: Error) => (failed = error)).then(() => {
      isOver = true;
      if (!isClosed && !isChanging) void course.gone(true).then(() => asks.drop());
    });
    const status = () => standing?.status;
    for (const until = Date.now() + readyWithin; status() === undefined || isAsking(); await pause(20)) {
      if (failed) throw failed;
      if (isOver) throw endedEarly('Claude');
      if (Date.now() > until && (standing ? status() === undefined : !fs.existsSync(sessions))) throw tooOld('Claude');
      if (Date.now() > until) return say('info', 'The agent asks something that only its own program can show. Answer it in the terminal.');
    }
  }

  async function deliver(words: string, message: Outgoing | null): Promise<void> {
    const before = prompts;
    course.expect(words, message);
    try {
      await box.deliver(words, message?.id ?? null, () => prompts > before);
    } catch (error) {
      course.forget({ message });
      throw error;
    }
    setTimeout(() => {
      // Unless it stands behind what runs, or behind a menu that it has opened.
      if (standing?.status !== 'busy') void course.pretend(message?.id ?? newId(), message);
    }, silentAfter).unref();
  }

  type Waiting = { message: Outgoing | null; work: Promise<void> };
  /** On their way into the box. */
  const waiting = new Set<Waiting>();
  function hand(words: string, message: Outgoing | null): Promise<void> {
    const one: Waiting = { message, work: deliver(words, message) };
    waiting.add(one);
    return one.work.finally(() => {
      waiting.delete(one);
      calledOff.delete(message?.id ?? null);
    });
  }

  type Unread = ReturnType<typeof course.waits>;
  /** Takes out of Claude's queue what it has not read, and gives what was the chat's of it. What was written over there waited too: that stands in the box, where the person finds it. */
  async function pull(): Promise<Unread> {
    const pulled = await box.pull();
    if (!pulled) return [];
    // Those that are not in it were read in this very moment.
    const unread = course.waits().filter(({ words }) => bare(pulled).includes(bare(words)));
    for (const one of unread) course.forget(one);
    const theirs = unread.reduce((rest, { words }) => rest.replace(words.trim(), ''), pulled).trim();
    if (theirs) await box.put(theirs);
    return unread;
  }

  async function stop(): Promise<void> {
    for (const { message } of waiting) calledOff.add(message?.id ?? null);
    await Promise.allSettled([...waiting].map(({ work }) => work));
    // What Claude was given a moment ago, from here or over there, has no line yet.
    lookAtStanding();
    for (const until = Date.now() + startsWithin; !course.turn && (course.waits().length > 0 || standing?.status === 'busy') && Date.now() < until; ) await pause(20);
    if (!course.turn) return;
    // Claude would go on with them after the stop. The core has them already.
    if (course.waits().length > 0) await pull();
    // A question that is open is answered with it.
    answeredThere();
    // What could not be taken out, for a question stood before it, Claude reads after the first key: then the turn goes on, up to the next.
    for (let tries = 0; tries < 6 && course.turn; tries++) {
      // At rest this key would open something else; then only the last lines have not come yet.
      if (standing?.status !== 'idle') await beside.press('\x1b');
      for (const until = Date.now() + 600; course.turn && Date.now() < until; ) await pause(20);
    }
    if (course.turn) return say('warning', didNotStop('Claude'));
    course.forget();
  }
  async function takeBack(messageId: string): Promise<boolean> {
    const isIt = ({ message }: { message: Outgoing | null }) => message?.id === messageId;
    const one = [...waiting].find(isIt);
    if (one) {
      calledOff.add(messageId);
      if (await one.work.then(() => false, () => true)) return true;
    }
    if (!course.waits().some(isIt)) return false;
    const unread = await pull();
    for (const { words, message } of unread) if (message?.id !== messageId) await hand(words, message);
    return unread.some(isIt);
  }

  async function change(wanted: Partial<AgentOptions>): Promise<void> {
    if (wanted.effort) effortOf(wanted.effort);
    if (course.turn || course.isBehind || waiting.size > 0 || course.waits().length > 0 || hasLeft) throw atWork('Claude');
    isChanging = true;
    let draft: string | null | undefined;
    try {
      draft = await box.read();
      await beside.end();
      // Nobody would end what is begun now.
      if (closing) throw trouble('agent-gone', 'This chat is closed');
      Object.assign(options, wanted);
      if (options.permission !== 'plan') beforePlan = options.permission;
      model = effort = null;
      await show();
      isChanging = false;
    } catch (error) {
      if (draft?.trim() && !closing) say('warning', draftLeft(draft.trim()));
      throw error;
    } finally {
      isChanging = false;
    }
    if (draft?.trim()) await box.put(draft);
  }

  const close = (): Promise<void> => (closing ??= farewell());
  async function farewell(): Promise<void> {
    asks.drop();
    await course.gone(true);
    isClosed = true;
    clearInterval(timer);
    await beside.end();
    hooks.close();
    endLeftovers(folder);
    if (spaceless) fs.rmSync(spaceless, { recursive: true, force: true });
  }

  try {
    const file = fileOf(session);
    if (!file) throw trouble('no-session', 'The agent has no session here yet. Send it a message first, then open its terminal.');
    await course.follow(file);
    tell({ type: 'identity', agentSession: session });
    await show();
  } catch (error) {
    await close();
    throw error;
  }
  return {
    send: (message) => hand(wordsFor(message), message),
    steer: (message) => hand(wordsFor(message), message),
    // What waits is read at once.
    async now() { await beside.press('\x18\x13'); },
    stop,
    async answer(askId, answer) { asks.answer(askId, answer); },
    change,
    async forget(choiceId) { asks.forget(choiceId); },
    fold: (keep) => hand(['/compact', keep].filter(Boolean).join(' '), null),
    takeBack,
    printed: (backgroundId) => printedOf({ file: course.prints.get(backgroundId) }),
    async stopBackground() { throw trouble('cannot', 'Stop it in the terminal: /tasks shows it there.'); },
    close,
  };
}
