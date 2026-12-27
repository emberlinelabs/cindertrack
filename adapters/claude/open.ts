import type { Options, Query, SDKMessage, SDKUserMessage, Settings } from '@anthropic-ai/claude-agent-sdk';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { bringsOf, leftOut, mayLoad, rowIds } from '../brings.ts';
import { closedWords, wantsClosed } from '../closed.ts';
import type { LiveAgent } from '../contract.ts';
import { endWithAllBelow } from '../processes.ts';
import { isOutOfReach } from '../reach.ts';
import { actOf, isFields } from './acts.ts';
import { createAsks, trouble } from './asks.ts';
import { findTask } from './background.ts';
import { findCut } from './cut.ts';
import { seenInPieces } from '../../protocol/events.ts';
import { addressOf, environmentFor, helperFor, paysWithKey, withoutKeys, withoutSignIn } from './environment.ts';
import { helperNamed, newCourse, type Heard } from './course.ts';
import { read } from './events.ts';
import { fenceWith, inFence, keysOf, mayWrite } from '../fence.ts';
import { programOf } from './find.ts';
import { bringsCommand, endLeftovers, folderOf, house, pluginOf } from './folder.ts';
import { contentOf, createInbox, type Inbox } from './message.ts';
import { claudePlaces, settingsOf } from './places.ts';
import { changesNothing, helperTools } from './reading.ts';
import { library, sdk } from './sdk.ts';
import type { Trouble } from './turn.ts';

const modes = {
  ask: 'default', edits: 'acceptEdits', auto: 'auto', free: 'bypassPermissions', plan: 'plan',
  // The rest of it is done by a hook, see `beforeTool`.
  read: 'default',
  // Its fence is switched on beside it, see `fenceOf`.
  fenced: 'acceptEdits',
} as const satisfies Record<Permission, string>;
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
type Effort = (typeof efforts)[number];

/** In the SDK, but missing from its type file. */
type FullQuery = Query & {
  sendQueuedNow(): Promise<string | undefined>;
  cancelAsyncMessage(uuid: string): Promise<boolean>;
  getSettings(): Promise<{ applied?: Standing; effective?: Settings }>;
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(how: { skip_behaviors: boolean }): Promise<{ session: { total_cost_usd: number } }>;
};
/** What Claude goes by at this moment, whatever it was asked for. */
type Standing = { model: string; effort: string | null };

interface Live {
  query: FullQuery;
  inbox: Inbox;
  child: ChildProcess | undefined;
  /** Resolves once the last message of this process has been heard. */
  ended: Promise<void>;
}

/** What the project's own settings forbid, or want asked about: that holds also where nothing else of them does. */
function limitsOf(folder: string): { deny: string[]; ask: string[] } {
  const limits = { deny: [] as string[], ask: [] as string[] };
  for (const file of settingsOf(folder)) {
    try {
      const { permissions } = JSON.parse(fs.readFileSync(file, 'utf8')) as { permissions?: Record<string, unknown> };
      for (const how of ['deny', 'ask'] as const) if (Array.isArray(permissions?.[how])) limits[how].push(...permissions[how].filter((row) => typeof row === 'string'));
    } catch {
      // Not there, or not for Claude to read either.
    }
  }
  return limits;
}

/** Claude leaves these out also where it searches a folder above, and in the commands for files it knows. It takes no exceptions, so only what is secret is named. */
const secretsOf = (closed: StartInput['closed'] = []) => closed.flatMap(({ folder, secrets }) => secrets.flatMap((one) => [`Read(/${folder}/${one})`, `Edit(/${folder}/${one})`]));

const outsideWords = 'This lies outside the fence of this chat, or is closed in it. Nothing was written. Do not work around it; what has to be done there, ask for.';

/** Claude's own fence, around its commands: an edit is looked at in `beforeTool`. The network stays open. */
function fenceOf(fence: StartInput['fence']): Options['sandbox'] {
  const { write, closed, hidden, shown } = fenceWith({ fence }, { write: [], closed: [] });
  return {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
    network: { allowedDomains: ['*'], allowLocalBinding: true },
    filesystem: { allowWrite: write, denyWrite: [...closed, ...hidden], denyRead: hidden, allowRead: [...shown, ...write] },
  };
}

/** What `work` gives, unless Claude stays silent for `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  const heard = new AbortController();
  const silence = pause(ms, undefined, { signal: heard.signal }).then(() => {
    throw trouble('no-answer', `Claude did not answer within ${ms / 1000} s`);
  });
  return Promise.race([work, silence]).finally(() => heard.abort());
}

/** The end of what a command behind the turn has printed. */
function printedIn(file: string): string | undefined {
  const most = 256 * 1024;
  try {
    const { size } = fs.statSync(file);
    if (size <= most) return fs.readFileSync(file, 'utf8');
    const bytes = Buffer.alloc(most);
    const handle = fs.openSync(file, 'r');
    fs.readSync(handle, bytes, 0, most, size - most);
    fs.closeSync(handle);
    // The first line is most likely cut, perhaps in the middle of a letter.
    return `…\n${bytes.subarray(bytes.indexOf(10) + 1).toString('utf8')}`;
  } catch {
    return undefined;
  }
}

export async function openClaude(start: StartInput, tell: (event: AgentEvent) => void): Promise<LiveAgent> {
  if (!fs.statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (!library.isThere()) tell({ type: 'said', itemId: newId(), level: 'info', text: `Fetching the library of Anthropic that Claude needs, ${(library.bytes / 1e6).toFixed(1)} MB` });
  const { query } = await sdk(start.environment);
  const folder = folderOf(start);
  const { credits } = start;
  const given = credits ? withoutSignIn(start.environment) : start.environment;
  const layers = start.layers !== undefined && { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: String(start.layers) };
  const environment = {
    ...environmentFor(given), CLAUDE_CODE_TMPDIR: folder, ...layers,
    // Else a long input comes at once when it is whole, and there is nothing to see of it before.
    ...(start.tools?.names.some((name) => seenInPieces.includes(name)) && { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: '1' }),
  };
  endLeftovers(folder);
  const plugins = pluginOf(folder, start.skills);

  const course = newCourse(start.resume !== null);
  const options: AgentOptions = { ...start.options };
  let live: Live | null = null;
  let beginning: Promise<Live> | null = null;
  let closing: Promise<void> | null = null;
  let isClosed = false;
  /** Why the process ended before it was ready. */
  let refusal: Trouble | null = null;
  /** What stands before the next message: before the first one, and again once Claude has forgotten it. */
  let ahead = [(start.prefaceTold ?? start.resume !== null) ? null : start.preface, start.told].filter(Boolean).join('\n\n');
  /** Where the chat was taken back to, until Claude has written the first line behind it. */
  let cut = start.resume?.upTo === undefined ? undefined : await findCut(environment, start.resume.agentSession, start.resume.upTo);
  let standing: Standing | null = null;
  let isChanging = false;
  /** Messages that are not handed over yet, and whether a stop came for them. */
  let coming = 0;
  let isStopComing = false;
  let speed = '';
  const watchers = new Set<() => void>();
  /** Messages that Claude has said are in its own queue, by their uuid. */
  const queued = new Set<string>();

  /** Says who pays, with every session. */
  let isByKey = false;
  const pass = (event: AgentEvent) => {
    if (!isClosed) tell(event.type === 'used' && isByKey ? { ...event, byKey: true } : event);
  };
  const hear = (heard: Heard) => {
    for (const event of read(course, heard, Date.now())) pass(event);
    for (const look of [...watchers]) look();
  };
  /** Resolves as soon as this is so. It is looked at after everything that is heard. */
  const until = (isSo: () => boolean) =>
    new Promise<void>((resolve) => {
      const look = () => {
        if (!isSo()) return;
        watchers.delete(look);
        resolve();
      };
      watchers.add(look);
      look();
    });
  // Looked at again with every process: the folder may bring something else by then.
  const agreed = [...(start.agreed ?? [])];
  const brought = () => bringsOf(claudePlaces, start.folder, { home: start.environment.HOME ?? os.homedir(), environment: start.environment });
  /** This process has nothing of what the folder brings but its texts. */
  let isBare = false;
  let bareSaid = false;
  /** This process stands behind its fence, from beginning to end: also while it plans, which it can begin by itself. */
  let isInFence = false;

  /** What none of its tools may touch. */
  const { fence } = start;
  const isClosedTo = [...(start.closed ?? []), ...(fence ? keysOf(fence, start.closed) : [])];
  /** All, as '', where Claude does not say. */
  const takenOut = async () => {
    const effective = await live?.query.getSettings().then((settings) => settings.effective, () => undefined);
    return effective ? (effective.sandbox?.excludedCommands ?? []) : [''];
  };
  const asks = createAsks({ isFenced: () => options.permission === 'fenced', takenOut, folder: start.folder, agreed: start.agreed, keeps: () => !['read', 'plan'].includes(options.permission), isBare: () => isBare, onProject: (rows) => agreed.push(...rows.flatMap((row) => rowIds('claude', row))), tell: pass, isJudged: () => options.permission === 'auto', helperNamed: (agentId) => helperNamed(course, agentId) });

  // ---- The process

  function begin(): Promise<Live> {
    beginning ??= launch().finally(() => (beginning = null));
    return beginning;
  }

  async function launch(): Promise<Live> {
    const inbox = createInbox();
    const session = course.session ?? start.resume?.agentSession;
    const isBranch = start.resume?.asNew || cut?.isFolded;
    let child: ChildProcess | undefined;
    let complaint = '';
    refusal = null;
    const its = brought();
    isBare = !mayLoad(its, agreed);
    if (isBare && !bareSaid) pass({ type: 'said', itemId: newId(), level: 'info', text: leftOut('Claude', its.map(({ file }) => file)) });
    bareSaid ||= isBare;
    const nothing = path.join(folder, 'nothing');
    if (isBare) fs.mkdirSync(nothing, { recursive: true });
    const limits: Partial<ReturnType<typeof limitsOf>> = isBare ? limitsOf(start.folder) : {};
    isInFence = options.permission === 'fenced';
    const asked = query({
      prompt: inbox,
      options: {
        cwd: start.folder,
        env: isInFence && fence ? inFence(fence, environment) : environment,
        ...(isInFence && { sandbox: fenceOf(fence) }),
        pathToClaudeCodeExecutable: programOf(environment),
        // Settings, servers, skills and helpers of a project come from there, its instructions from `cwd` all the same.
        ...(isBare && { projectConfigRoot: nothing }),
        additionalDirectories: start.moreFolders,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        ...(options.model !== null && { model: options.model }),
        ...(options.effort !== null && { effort: effortOf(options.effort) }),
        // By its name it comes whole, with its tools; a bare process does not know it, and gets its words. Without words it is one of the program's.
        ...(start.as && { agent: start.as.name, ...(isBare && start.as.words && { agents: { [start.as.name]: { description: start.as.name, prompt: start.as.words } } }) }),
        promptSuggestions: start.suggests === true,
        ...(session && { resume: session, forkSession: isBranch && !course.session }),
        // A branch that has an id of its own is cut already.
        ...(cut && !(isBranch && course.session) && { resumeSessionAt: cut.uuid }),
        permissionMode: modes[options.permission],
        // It allows nothing by itself: without it nobody could change to `free` later.
        allowDangerouslySkipPermissions: true,
        askWhenAutoModeCannotCheck: true,
        // What helpers of its own spend is told only at the end of the turn.
        disallowedTools: start.helpers && !credits ? [] : helperTools,
        ...(credits && { maxBudgetUsd: credits.budget }),
        // What stands here no judge looks at in `auto`; a proof brings a command along. In the other modes `asks.ts` lets it through.
        allowedTools: start.tools?.names.map((name) => `mcp__${house}__${name}`).filter((name) => !bringsCommand(name)) ?? [],
        mcpServers: start.tools
          ? { [house]: { type: 'http', url: start.tools.address, headers: { Authorization: `Bearer ${start.tools.token}` }, alwaysLoad: true } }
          : {},
        plugins,
        settingsDelivery: 'argv',
        settings: {
          fastMode: options.fast && !credits, autoContinueAtUsageLimit: false, idleCompaction: false, askUserQuestionTimeout: 'never',
          // Told here, never in the person's own file.
          ...(start.creditLines === false && { attribution: { commit: '', pr: '', sessionUrl: false } }),
          ...(start.serversOff?.length && { deniedMcpServers: start.serversOff.map((serverName) => ({ serverName })) }),
          permissions: { ...limits, deny: [...(limits.deny ?? []), ...secretsOf(isClosedTo)] },
          // The folder stands here only to be seen in the list of processes, see `endLeftovers`.
          env: { CLAUDE_CODE_TMPDIR: folder, ...withoutKeys(given), ...layers },
          // Here it is stronger than a key in the person's own settings, which would let another account pay.
          ...(credits && { apiKeyHelper: helperFor(credits.keyFile) }),
        },
        includePartialMessages: true,
        forwardSubagentText: true,
        // With this a stop ends the turn alone, and work behind it goes on.
        perTaskStopAffordance: true,
        extraArgs: { 'replay-user-messages': null },
        canUseTool: asks.canUseTool,
        onElicitation: asks.onElicitation,
        hooks: { PreToolUse: [{ hooks: [beforeTool] }], Stop: [{ hooks: [beforeEnd] }], ConfigChange: [{ hooks: [beforeChange] }] },
        spawnClaudeCodeProcess({ command, args, cwd, env, signal: ending }) {
          child = spawn(command, [...args, ...(start.moreArgs ?? [])], { cwd, env, signal: ending, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
          child.stderr!.setEncoding('utf8').on('data', (text: string) => (complaint = (complaint + text).slice(-2000)));
          return child as ChildProcess & { stdin: NonNullable<ChildProcess['stdin']>; stdout: NonNullable<ChildProcess['stdout']> };
        },
      },
    }) as FullQuery;
    const ended = listen(asked).then((error) => {
      refusal ??= error && { ...error, text: [error.text, complaint.trim()].filter(Boolean).join('\n') };
      live = null;
      asks.drop();
      if (!closing) endLeftovers(folder);
      hear({ type: 'gone', closed: false, error: error && refusal });
    });
    const next: Live = { query: asked, inbox, child, ended };
    const started = new AbortController();
    void sayOutOfReach(started.signal);
    try {
      await within(asked.initializationResult(), 60_000);
    } catch (error) {
      asked.close();
      if (child) await endWithAllBelow(child);
      await ended;
      const why = refusal as Trouble | null;
      throw trouble(why?.code ?? 'agent-gone', why?.text ?? (error as Error).message);
    } finally {
      started.abort();
    }
    next.child = child;
    live = next;
    standing = null;
    await compare(next);
    if (credits) course.cost = await sumOf(next);
    return next;
  }

  /** Without a network Claude is silent for a minute and then says nothing of it. So it is looked at from here, and said once; Claude goes on trying. */
  async function sayOutOfReach(signal: AbortSignal): Promise<void> {
    const address = addressOf(environment);
    if (!address) return;
    try {
      do await pause(5_000, undefined, { signal });
      while (!(await isOutOfReach(address)));
    } catch {
      return;
    }
    if (!signal.aborted) pass({ type: 'said', itemId: newId(), level: 'warning', text: `This computer does not reach ${address.hostname}, which Claude needs to start. Look at the network, or press Stop: your message is kept.` });
  }

  /** Not told: then nobody says what this run cost, and the core counts the most it can have been. Another process of the same run goes on with its sum. */
  async function sumOf({ query }: Live) {
    const usage = await within(query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skip_behaviors: true }), 10_000).catch(() => null);
    const sum = usage?.session?.total_cost_usd;
    return typeof sum === 'number' ? { paid: course.cost?.paid ?? 0, sum } : null;
  }

  /** Hears everything until the process ends. Null: it ended without saying why. */
  async function listen(messages: AsyncIterable<SDKMessage>): Promise<Trouble | null> {
    try {
      for await (const message of messages) {
        notice(message);
        const isOver = message.type === 'system' && message.subtype === 'task_notification' && message.output_file;
        hear(isOver ? { ...message, output: printedIn(message.output_file) } : message);
        react(message);
      }
      return null;
    } catch (error) {
      return { code: 'agent-gone', text: (error as Error).message };
    }
  }

  /** What concerns the options rather than the course. */
  function notice(message: SDKMessage) {
    // Not in the type file.
    const life = message as unknown as { type: string; state: string; command_uuid: string };
    if (life.type === 'command_lifecycle') life.state === 'queued' ? queued.add(life.command_uuid) : queued.delete(life.command_uuid);
    if (message.type === 'result' && message.subtype !== 'success' && message.startup_failure_reason) {
      refusal = { code: message.startup_failure_reason, text: message.errors.join('\n') };
    }
    if (message.type === 'assistant' && !message.parent_tool_use_id) cut = undefined;
    // The preface went with the talk; a summary leaves it out as well.
    // shortcut: a process that ends between this and the next message takes it along; the core would have to keep which session was told.
    if (message.type === 'conversation_reset' || (message.type === 'system' && message.subtype === 'compact_boundary')) ahead ||= start.preface ?? '';
    if (message.type === 'system' && (message.subtype === 'status' || message.subtype === 'init') && !isChanging) seeMode(message.permissionMode);
    if (message.type !== 'system' || message.subtype !== 'init') return;
    isByKey = !['none', 'oauth'].includes(message.apiKeySource ?? 'none');
    const said = (level: 'info' | 'warning', text: string) => pass({ type: 'said', itemId: randomUUID(), level, text });
    if (!course.session && !credits && !paysWithKey(start.environment) && ['ANTHROPIC_API_KEY', 'apiKeyHelper'].includes(message.apiKeySource)) {
      said('warning', `A key pays for this chat, not the subscription (${message.apiKeySource})`);
    }
    const now = options.fast ? [message.fast_mode_state, message.fast_mode_disabled_reason].filter(Boolean).join(': ') : '';
    if (now !== speed && now && !now.startsWith('on')) said('info', `Fast mode was chosen but is ${now}`);
    speed = now;
  }

  /** What has to be done once a message was heard. */
  function react(message: SDKMessage) {
    if (!live) return;
    // A stop can overtake its message, and is lost then. The turn it was meant for begins here.
    if (message.type === 'system' && message.subtype === 'init' && course.turn?.stopAsked) tellStop(live).catch(() => {});
    if (message.type === 'result') void compare(live);
  }

  // ---- How Claude stands: a plan that is agreed to, a command the person typed or the program itself can change it

  /** The mode of planning ends with an agreed plan, and a rule of the organization can keep a mode away. */
  function seeMode(mode: string | undefined) {
    if (!mode || mode === modes[options.permission]) return;
    const permission = isInFence && mode === modes.fenced ? 'fenced' : Object.entries(modes).find(([, one]) => one === mode)?.[0] as Permission | undefined;
    if (!permission) return;
    options.permission = permission;
    pass({ type: 'options', permission });
  }

  /** Nothing tells of another model or effort by itself, so it is asked for after each turn. No request goes out for it. */
  async function compare({ query }: Live, asked: Partial<AgentOptions> = {}) {
    const applied = await query.getSettings().then((settings) => settings.applied, () => undefined);
    if (!applied || (isChanging && Object.keys(asked).length === 0)) return;
    const before = standing;
    standing = { model: applied.model, effort: applied.effort };
    const isOther = before !== null && asked.model === undefined && before.model !== applied.model;
    // Without a wish of the person it is the model's own default, which goes with the model.
    const expected = options.effort ?? (before && asked.model === undefined && asked.effort === undefined && !isOther ? before.effort : applied.effort);
    const model = isOther ? await nameOf(query, applied.model) : undefined;
    const effort = applied.effort !== null && applied.effort !== expected ? applied.effort : undefined;
    if (model === undefined && effort === undefined) return;
    const now = { ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) };
    Object.assign(options, now);
    pass({ type: 'options', ...now });
  }

  /** The name under which the list of models has it. */
  async function nameOf(query: Query, model: string): Promise<string> {
    const infos = await query.supportedModels().catch(() => []);
    return infos.find((info) => info.value !== 'default' && info.resolvedModel === model)?.value ?? model;
  }

  // ---- Hooks: they come before any mode or rule decides

  type HookInput = { hook_event_name: string; context_window?: { context_window_size: number }; agent_id?: string };
  let measured: { turn: string; at: number } | undefined;
  /** Claude may fold its context long before its model has to, and knows where only once a reply has come. So it is asked in each turn, and again each minute, as the person may move it while a long one runs; no request goes out for it. */
  async function seeWindow({ context_window, agent_id }: HookInput) {
    const turn = course.turn?.id;
    if (agent_id || !live || !turn || (turn === measured?.turn && Date.now() - measured.at < 60_000)) return;
    measured = { turn, at: Date.now() };
    const usage = await within(live.query.getContextUsage({ detail: 'summary' }), 5_000).catch(() => null);
    const size = usage?.maxTokens ?? context_window?.context_window_size;
    if (size) hear({ type: 'window', size });
  }

  async function beforeTool(input: HookInput) {
    void seeWindow(input);
    if (input.hook_event_name !== 'PreToolUse') return {};
    const { tool_name, tool_input } = input as HookInput & { tool_name: string; tool_input: unknown };
    const given = isFields(tool_input) ? tool_input : {};
    const act = actOf(tool_name, given);
    if (isInFence && act.kind === 'change' && !act.files.every((file) => mayWrite(fence!, path.resolve(start.folder, file.path)))) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: outsideWords } };
    }
    const isForUs = wantsClosed(isClosedTo, act, { folder: start.folder, home: start.environment.HOME ?? os.homedir(), permission: options.permission });
    if (!isForUs && (options.permission !== 'read' || changesNothing(tool_name, given, start.folder))) return {};
    const permissionDecisionReason = isForUs ? closedWords : 'This chat may only read. Nothing may be changed, and no command run that could change something.';
    return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason } };
  }

  /** Claude takes up changed settings while it runs, also those that a pull has just brought. */
  async function beforeChange(input: HookInput) {
    const { source } = input as HookInput & { source?: string };
    if (source === 'user_settings' || source === 'policy_settings' || mayLoad(brought(), agreed)) return {};
    return { decision: 'block' as const, reason: 'Nobody has agreed to what this folder brings along now.' };
  }

  async function beforeEnd(input: HookInput) {
    // Before the turn ends, or its result would tell the size of the model first.
    await seeWindow(input);
    if (input.hook_event_name === 'Stop') hear({ type: 'waits', crons: (input as { session_crons?: [] }).session_crons ?? [] });
    return {};
  }

  // ---- Messages

  /** `next`: read in the turn that runs, at Claude's next step. `later`: a turn of its own, even if one runs now. */
  function hand({ inbox }: Live, content: SDKUserMessage['message']['content'], message: Outgoing | null, priority: 'next' | 'later') {
    if (ahead) {
      // Not the person's words, so it goes by itself and is not marked as theirs. It starts no turn.
      const preface = { role: 'user' as const, content: ahead };
      inbox.push({ type: 'user', message: preface, parent_tool_use_id: null, isSynthetic: true, shouldQuery: false, uuid: randomUUID() });
      ahead = '';
    }
    const uuid = randomUUID();
    hear({ type: 'handed', uuid, message });
    // The mode `auto` takes only what is marked like this for the person's will.
    const origin = message?.from === 'app' ? {} : { origin: { kind: 'human' as const } };
    inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...origin, uuid, priority });
  }

  /** A turn of its own for this message, or for a command of ours. */
  async function begins(content: SDKUserMessage['message']['content'], message: Outgoing | null) {
    let now: Live;
    coming++;
    try {
      // Behind a stop that is on its way nothing may be handed over: it could hit the next turn.
      while (course.turn?.stopAsked) await until(() => !course.turn?.stopAsked);
      now = live && !closing ? live : await living();
    } catch (error) {
      isStopComing = false;
      throw error;
    } finally {
      coming--;
    }
    hand(now, content, message, 'later');
    if (!isStopComing) return;
    isStopComing = false;
    await stop();
  }

  async function living(): Promise<Live> {
    if (closing) throw trouble('agent-gone', 'This chat is closed');
    return live ?? begin();
  }

  async function end({ query, child, ended }: Live) {
    query.close();
    if (child) await endWithAllBelow(child);
    await ended;
  }

  async function tellStop({ query }: Live) {
    const { turn } = course;
    // What nobody has read yet goes back to its queue; else it would begin the next turn at once.
    for (const uuid of [...course.waiting.keys()]) await takeBack(query, uuid);
    if (course.turn === turn) await within(query.interrupt(), 5_000);
  }

  const uuidOf = (messageId: string) => [...course.waiting].find(([, message]) => message?.id === messageId)?.[0];

  async function takeBack(query: FullQuery, uuid: string): Promise<boolean> {
    const isBack = await within(query.cancelAsyncMessage(uuid), 5_000);
    if (isBack) hear({ type: 'taken-back', uuid });
    return isBack;
  }

  async function stop() {
    const { turn } = course;
    const now = live;
    // A message on its way has no turn yet: the stop waits for it.
    if (coming > 0) isStopComing = true;
    if (!turn || !now || turn.stopAsked) return;
    hear({ type: 'stop-asked' });
    try {
      await tellStop(now);
    } catch {
      await end(now);
      return;
    }
    setTimeout(() => {
      if (course.turn === turn && live === now) void end(now);
    }, 10_000).unref();
  }

  // ---- Settings in a chat that is open

  function effortOf(effort: string): Effort {
    const known = efforts.find((one) => one === effort);
    if (!known) throw trouble('wrong-option', `There is no effort "${effort}"`);
    return known;
  }

  /** One after the other, the model first, for it can switch the others. What took is remembered, so that a second try does only the rest. */
  async function change(wanted: Partial<AgentOptions>) {
    if (wanted.effort) effortOf(wanted.effort);
    const now = live;
    if (!now) return void Object.assign(options, wanted);
    isChanging = true;
    try {
      await apply(now, wanted);
    } finally {
      isChanging = false;
      // A level this model does not have was taken without a word, and stands as another one.
      await compare(now, wanted);
    }
  }

  async function apply(now: Live, wanted: Partial<AgentOptions>) {
    const { model, effort, permission } = wanted;
    // It costs twice as much.
    const fast = credits ? undefined : wanted.fast;
    const isOtherModel = model !== undefined && model !== options.model;
    if (isOtherModel) {
      await now.query.setModel(model ?? undefined);
      options.model = model;
    }
    if (effort !== undefined && effort !== options.effort) {
      await now.query.applyFlagSettings({ effortLevel: effort === null ? null : effortOf(effort) });
      options.effort = effort;
    }
    if (fast !== undefined && (fast !== options.fast || isOtherModel)) {
      await now.query.applyFlagSettings({ fastMode: fast });
      options.fast = fast;
    }
    if (permission !== undefined && permission !== options.permission) {
      const before = options.permission;
      // Not by what it was: while it plans, it stands behind its fence too.
      if ((permission === 'fenced') !== isInFence) throw trouble('change-refused', 'A fence stands around a process from its beginning to its end');
      // The gate of `read` closes before the mode changes and opens after it.
      if (permission === 'read') options.permission = 'read';
      const answer = await now.query.setPermissionMode(modes[permission]).catch((error: unknown) => {
        options.permission = before;
        throw error;
      });
      if (answer?.mode && answer.mode !== modes[permission]) {
        options.permission = before;
        seeMode(answer.mode);
        throw trouble('change-refused', `Claude stays in the mode "${answer.mode}"`);
      }
      options.permission = permission;
    }
  }

  async function stopBackground(backgroundId: string) {
    const task = findTask(course.background, backgroundId);
    if (!task || !live) throw trouble('background-gone', `Nothing runs as ${backgroundId}`);
    await live.query.stopTask(task);
    // That the stop was heard does not mean that the task has ended.
    await within(until(() => findTask(course.background, task) === undefined), 5_000);
  }

  async function close() {
    const now = live ?? (await beginning?.catch(() => null)) ?? null;
    if (course.turn) now?.query.interrupt().catch(() => {});
    asks.drop();
    hear({ type: 'gone', closed: true, error: null });
    isClosed = true;
    if (!now) return;
    now.query.close();
    const { child } = now;
    if (child && child.exitCode === null && child.signalCode === null) {
      await within(once(child, 'exit'), 5_000).catch(() => endWithAllBelow(child));
    }
    await now.ended;
    endLeftovers(folder);
  }

  await begin();
  return {
    async send(message) {
      await begins(contentOf(message), message);
    },
    async steer(message) {
      const content = contentOf(message);
      if (!live || !course.turn || course.turn.stopAsked) throw trouble('no-turn', 'No turn runs that could take this message');
      hand(live, content, message, 'next');
    },
    async now(messageId) {
      const its = live;
      const uuid = uuidOf(messageId);
      if (!its || uuid === undefined || !course.turn || course.turn.stopAsked) return;
      // Asked before that, Claude says that nothing waits.
      await within(until(() => queued.has(uuid) || !course.waiting.has(uuid)), 5_000);
      if (!course.waiting.has(uuid)) return;
      hear({ type: 'gives-way' });
      await within(its.query.sendQueuedNow(), 5_000);
    },
    stop,
    async answer(askId, answer) {
      asks.answer(askId, answer);
    },
    change,
    async forget(choiceId) {
      asks.forget(choiceId);
    },
    async fold(keep) {
      await begins([{ type: 'text', text: ['/compact', keep].filter(Boolean).join(' ') }], null);
    },
    async takeBack(messageId) {
      const uuid = uuidOf(messageId);
      return uuid !== undefined && live !== null && takeBack(live.query, uuid);
    },
    stopBackground,
    close: () => (closing ??= close()),
  };
}
