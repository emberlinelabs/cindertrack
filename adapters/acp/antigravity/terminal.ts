import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { personsHome } from '../../accounts.ts';
import { atWork, didNotStop, draftLeft, endedEarly, tooOld, wouldClose } from '../../beside.ts';
import { bringsOf, hasOurName, mayLoad } from '../../brings.ts';
import { closedWords, wantsClosed } from '../../closed.ts';
import type { Beside, LiveAgent } from '../../contract.ts';
import { actOf } from '../acts.ts';
import { isWithin } from '../asks.ts';
import { openAsking } from '../asking.ts';
import { follow, newCourse, type Happening, type Used } from '../events.ts';
import { environmentFor, modelsOf, programOf, storeWords } from '../find.ts';
import { pairOf } from '../models.ts';
import { planAfter, wordsOf } from '../open.ts';
import { fieldsOf, trouble, type Fields, type Profile } from '../profile.ts';
import { boxOf } from './box.ts';
import { gateOf } from './gate.ts';
import { openHooks, type Event, type HookInput, type Standing } from './hooks.ts';
import { agentModes, furnish, launchOf } from './launch.ts';
import { formOf, isAllowed, repliesOf, requestOf } from './questions.ts';
import { calledIn, isCut, personIn, resultOf, startOf, type Called } from './steps.ts';
import { transcriptOf, type Line } from './transcript.ts';

/**
 * A chat whose Antigravity is its own program in the terminal beside it (`Abilities.sharesTerminal`). There is no other process of it: `agy acp` would write
 * into the same conversation without hearing of the program. Only what Google documents for people who use or extend it is used: its hooks tell what it does
 * (`hooks.ts`), its log what was said (`transcript.ts`), and words go into its box (`box.ts`) or, while it works, through a hook. Keys are what a person presses.
 */

const lookEvery = 100;
const readyWithin = 20_000;
/** The program tells of a change after 300 ms at the latest. */
const settledAfter = 1_000;
/** So long after its end is told a last line of the log may come. */
const lastWordsIn = 150;
const keyWithin = 1_000;
/** The first choice of each of its questions about a call: yes, this once. */
const yes = '1';
const escape = '\x1b';
/** Its own tools that change nothing and are never asked about. */
const quiet: ReadonlySet<string> = new Set(['manage_task', 'update_steps', 'send_message', 'schedule', 'invoke_subagent', 'define_subagent', 'manage_subagents', 'swarm', 'list_resources']);
const closing: ReadonlySet<string> = new Set(['/exit', '/quit']);
const permissions: Record<string, Permission> = { 'accept-edits': 'edits', auto: 'auto', plan: 'plan' };

interface Turn { stopping: boolean; used: Used | null; plan: { itemId: string; text: string; file?: string } | null; planAsk?: string }
interface Sent { message: Outgoing; words: string; /** The person's words with an answer: they stand there already. */ isNote: boolean; isCalledOff: boolean }
interface Asked { needs: PromiseWithResolvers<void>; does: PromiseWithResolvers<boolean> }

const bare = (text: string) => text.replace(/\s+/g, ' ').trim();
const deny = (reason: string) => ({ decision: 'deny', reason });
const textIn = (file: string): string | null => {
  try {
    return statSync(file).size < 1_000_000 ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
};

const elsewhere = 'The terminal has gone on to another conversation. What is said there does not come into this chat. Close the terminal and open it again to have this one back.';

export async function openInTerminal(profile: Profile, start: StartInput, pass: (event: AgentEvent) => void, beside: Beside): Promise<LiveAgent> {
  if (!statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (!start.resume) throw trouble('no-session', 'The agent has no session here yet. Send it a message first, then open its terminal.');
  const session = start.resume.agentSession;
  const environment = environmentFor(start.environment);
  const home = personsHome(environment);
  const brought = bringsOf(profile.places!, start.folder, { home, environment });
  if (!mayLoad(brought, start.agreed)) throw trouble('not-agreed', `${profile.label} cannot leave out what this folder brings along, and nobody has agreed to it here: ${[...new Set(brought.map(({ file }) => file))].join(', ')}. Agree to it, or choose another agent.`);
  const [program] = programOf(profile, environment);
  const store = storeWords(profile, session, environment);
  const base = start.scratch ?? os.tmpdir();
  const folder = realpathSync(mkdtempSync(path.join(/\s/.test(base) ? '/tmp' : base, 'agy-')));
  const folders = [start.folder, ...start.moreFolders].flatMap((one) => [one, realpathSync(one)]);
  const transcript = transcriptOf(path.join(environment.HOME ?? home, '.gemini', store[1] ?? 'antigravity-cli', 'brain', session, '.system_generated/logs/transcript.jsonl'));

  let options: AgentOptions = { ...start.options };
  let beforePlan: Permission = options.permission === 'plan' ? 'ask' : options.permission;
  let ahead = [start.prefaceTold === false && start.preface, start.told].filter(Boolean).join('\n\n');
  let course = newCourse(newId());
  let turn: Turn | null = null;
  /** The model is at it, or a tool it waits for. Behind that a subagent may go on, and the turn with it. */
  let isWorking = false;
  let heardAt = 0;
  /** Its end was told, and the last lines may still come. */
  let ended: { at: number; reason: string; error: string; isIdle: boolean } | null = null;
  let last: Line | undefined;
  let standing: Standing | null = null;
  let standingAt = 0;
  let model: { id: string; effort?: string } | null = null;
  let hasLeft = false;
  /** Stopped by the chat, and nobody has spoken to it since. */
  let isStopped = false;
  let isChanging = false;
  let shutting: Promise<void> | null = null;

  /** Not given to the program yet. */
  let waiting: Sent[] = [];
  /** Given to it by a hook, and not in its log yet. */
  const given: Sent[] = [];
  /** Sent from its box, and not in its log yet: what comes while it works waits there. */
  let typed: Sent[] = [];
  let typedAt = 0;
  let boxing: Promise<unknown> = Promise.resolve();

  const tell = (event: AgentEvent) => { if (!shutting) pass(event); };
  const hear = (happening: Happening) => {
    const [next, events] = follow(course, happening, profile);
    course = next;
    events.forEach(tell);
    // It has begun by itself, such as at the end of a command in the background.
    if (course.turn && !turn) turn = newTurn();
    for (const event of events) if (turn?.plan) turn.plan = planAfter(turn.plan, event, profile);
  };
  const say = (key: string, level: 'info' | 'warning', text: string) => hear({ type: 'aside', aside: { type: 'said', key, level, text }, at: Date.now() });
  const update = (one: Extract<Happening, { type: 'update' }>['update']) => hear({ type: 'update', update: one, at: Date.now() });
  const until = async (ready: () => boolean, withinMs: number) => {
    for (const end = Date.now() + withinMs; !ready() && Date.now() < end; ) await pause(10);
    return ready();
  };
  const alive = () => { if (shutting) throw trouble('agent-gone', `${profile.label} is closed`); };
  const newTurn = (): Turn => ({ stopping: false, used: null, plan: options.permission === 'plan' ? { itemId: '', text: '' } : null });

  // ---- What it asks

  const gate = gateOf();
  const isForUs = (act: Parameters<typeof wantsClosed>[1]) => wantsClosed(start.closed ?? [], act, { folder: start.folder, home, ownHome: environment.HOME, permission: options.permission });
  const actIn = (call: Called) => actOf({ ...call, title: null, places: [], diffs: [], text: '', terminals: [], output: undefined }, profile);
  const isOfOurs = ({ input }: Called) => typeof input.Path === 'string' && isWithin(folder, path.resolve(start.folder, input.Path));
  /** The words of the person with the no that is just being given. */
  let note = '';
  const asked = new Map<string, Asked>();
  const asking = openAsking(profile, folders, start.skills.map((skill) => skill.folder), start.agreed ?? [], isForUs, {
    hear, tell,
    course: () => course,
    permission: () => options.permission,
    granted: () => [],
    isStopped: () => shutting !== null || turn?.stopping === true,
    isOurTurn: () => true,
    note: (text) => (note = text),
    changed: () => {},
    asks(callId) {
      const one = asked.get(callId);
      one?.needs.resolve();
      return one?.does.promise ?? Promise.resolve(true);
    },
  }, hasOurName(profile.places!, start.folder, { home, environment }) ? [] : start.tools?.names);

  /** The call that was let through: when, and since when its question stands open there. */
  let through: { id: string; isHelpers: boolean; at: number; askedAt: number | null; isOver: boolean } | null = null;
  function settle(id: string): void {
    asking.withdraw(id);
    asked.get(id)?.does.resolve(false);
    asked.delete(id);
    if (through?.id !== id) return gate.settle(id);
    through.isOver = true;
    // What is told of its question may be on its way, and would be taken for that of the next call.
    if (through.askedAt === null || standing?.tool_confirmation_pending !== true) letNext(id);
    else setTimeout(() => letNext(id), settledAfter).unref();
  }
  function letNext(id: string): void {
    if (through?.id === id) through = null;
    gate.settle(id);
  }
  const isThrough = (id: string) => through?.id === id && !through.isOver;
  const letThrough = async (id: string, isHelpers: boolean, gone: AbortSignal) => {
    if (!(await gate.enter(id, gone))) return false;
    through = { id, isHelpers, at: Date.now(), askedAt: null, isOver: false };
    return true;
  };

  async function press(keys: string, times: number, id: string): Promise<void> {
    for (let tries = 0; tries < times && isThrough(id) && !shutting; tries++) {
      await beside.press(keys);
      await until(() => !isThrough(id), keyWithin);
    }
  }

  /** Before a tool runs. What this says goes for the program in each of its modes; an empty answer leaves it to the program, which may ask over there. */
  async function before(input: HookInput, isHelpers: boolean, gone: AbortSignal): Promise<object> {
    const named = calledIn(input.toolCall);
    if (!named) return {};
    if (turn?.stopping || isStopped) return deny('The person has stopped this.');
    const call = isHelpers ? { ...named, id: `${input.conversationId}:${named.id}` } : named;
    steps.set(`${input.conversationId} ${input.stepIdx}`, call.id);
    const isClosed = isForUs(actIn(call)) || isOfOurs(call);
    update(startOf(call, (file) => (isClosed ? null : textIn(path.resolve(start.folder, file)))));
    if (isClosed) return deny(closedWords);
    if (quiet.has(call.name)) return {};
    if (call.name === 'ask_question') return question(call, isHelpers, gone);

    const mine: Asked = { needs: Promise.withResolvers(), does: Promise.withResolvers() };
    asked.set(call.id, mine);
    const reply = asking.permission(requestOf(input.conversationId, call)).then(isAllowed);
    const decided = await Promise.race([reply, mine.needs.promise.then(() => undefined)]);
    if (decided !== undefined) {
      asked.delete(call.id);
      return decided ? { decision: 'auto_approve' } : deny(closedWords);
    }
    if (isHelpers && options.permission !== 'auto') {
      // Its question would be a line over there that knows a yes only, so it stands in the chat alone. What the program never asks about it is not asked here.
      const isRead = call.kind === 'read' && folders.some((one) => isWithin(one, path.resolve(start.folder, String(call.input.Path))));
      if (isRead) settle(call.id);
      else {
        gone.addEventListener('abort', () => settle(call.id), { once: true });
        mine.does.resolve(true);
      }
      const isYes = await reply;
      asked.delete(call.id);
      const words = note;
      note = '';
      return isYes === null ? (isRead ? {} : deny('The person has stopped this.')) : isYes ? { decision: 'auto_approve' } : deny(words || 'The person said no.');
    }
    if (!(await letThrough(call.id, isHelpers, gone))) {
      settle(call.id);
      return deny('The person has stopped this.');
    }
    void reply.then(async (isYes) => {
      if (isYes === null || !isThrough(call.id)) return;
      if (isYes) return press(yes, 3, call.id);
      // The protocol of its question has no room for words: they are the next message.
      if (note) waiting.unshift(sentOf({ id: newId(), text: note, files: [] }, true));
      note = '';
      await press(escape, 2, call.id);
    });
    return {};
  }

  /** What the chat answered to its questions, by the call: that takes the place of its result. */
  const answers = new Map<string, string>();
  async function question(call: Called, isHelpers: boolean, gone: AbortSignal): Promise<object> {
    if (!isHelpers && !(await letThrough(call.id, false, gone))) return deny('The person has stopped this.');
    if (isHelpers) gone.addEventListener('abort', () => asking.withdraw(call.id), { once: true });
    const reply = asking.question(formOf(call)).then((said) => repliesOf(call, said));
    if (isHelpers) return reply.then(({ text }) => deny(text === null ? 'The person passed over the question.' : `The person has answered in the chat:\n${text}`));
    void reply.then(async ({ isWithdrawn, text, count }) => {
      if (isWithdrawn) return;
      // Before its question stands there this key would stop the turn.
      await until(() => standing?.agent_state === 'tool_use' && through !== null && standingAt >= through.at, readyWithin);
      if (text !== null) answers.set(call.id, text);
      await press(escape, count, call.id);
    });
    return {};
  }

  // ---- What it tells

  /** The calls, by the conversation and the number of the step they are. */
  const steps = new Map<string, string>();
  const running = new Set<string>();
  const helpers = new Map<string, ReturnType<typeof transcriptOf>>();
  /** Subagents that go on. */
  const busy = new Set<string>();
  /** Those of a turn that was stopped do nothing more, until they are spoken to again. */
  const over = new Set<string>();

  function heardResult(conversation: string, line: Line): void {
    const id = steps.get(`${conversation} ${line.step_index}`);
    if (id === undefined) return;
    if (line.status === 'ERROR' && isCut(line)) hear({ type: 'refused', callId: id });
    update(resultOf(id, line));
    if (line.status === 'RUNNING') running.add(id);
    else settle(id);
  }

  function heardLine(line: Line): void {
    if (line.type === 'USER_INPUT') heardPerson(line);
    else if (line.type === 'PLANNER_RESPONSE') {
      const messageId = `step-${line.step_index}`;
      if (line.thinking) update({ sessionUpdate: 'agent_thought_chunk', messageId, content: { type: 'text', text: line.thinking } });
      if (line.content) update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: line.content } });
      if (turn && line.output_tokens) {
        const { input = 0, cacheRead = 0, cacheWritten = 0, output = 0 } = turn.used ?? {};
        turn.used = { ...(model && { model: model.id }), input: input + (line.input_tokens ?? 0), cacheRead: cacheRead + (line.cache_read_tokens ?? 0), cacheWritten, output: output + line.output_tokens };
      }
    } else if (line.type === 'CHECKPOINT') {
      update({ sessionUpdate: 'compaction_update', status: 'completed', ...(line.content && { summary: [{ type: 'text', text: line.content }] }) } as unknown as Parameters<typeof update>[0]);
    } else heardResult(session, line);
    last = line;
  }

  function heardPerson(line: Line): void {
    // The turn before was stopped, or its end was told a moment ago.
    if (turn && !turn.planAsk && (isCut(last) || ended?.isIdle)) conclude();
    if (turn?.planAsk) finish('done');
    const text = personIn(line, standing?.cycle_mode === 'plan');
    const isOurs = (one: Sent | undefined): one is Sent => one !== undefined && bare(one.words) === bare(text);
    let ours: Sent | undefined;
    if (line.source === 'SYSTEM_SDK') {
      // Another hook of the person may give it words too.
      if (!isOurs(given[0])) return;
      ours = given.shift();
    } else if ((ours = typed.find(isOurs))) typed = typed.filter((one) => one !== ours);
    [isWorking, heardAt, isStopped] = [true, Date.now(), false];
    const isSilent = ours ? ours.isNote : !text;
    const message = ours?.message ?? { id: newId(), text, files: [] };
    if (turn) return isSilent ? undefined : hear({ type: 'person', message });
    turn = newTurn();
    hear({ type: 'begin', ...(!isSilent && { person: message }) });
    // It was on its way when the chat was stopped.
    if (ours?.isCalledOff) void stop();
  }

  function look(): void {
    if (shutting) return;
    transcript.read().forEach(heardLine);
    for (const [conversation, its] of helpers) for (const line of its.read()) heardResult(conversation, line);
  }

  function conclude(): void {
    const { reason = '', error = '' } = ended ?? {};
    ended = null;
    isWorking = false;
    gate.clear();
    through = null;
    for (const id of [...asked.keys()]) settle(id);
    if (!turn || turn.planAsk) return;
    const isRefused = course.turn?.refused === true;
    if (turn.stopping || (!isRefused && (isCut(last) || reason === 'USER_CANCELED'))) return finish('stopped');
    if (reason === 'ERROR') return finish('failed', { code: 'agent-error', text: error || reason });
    const plan = options.permission === 'plan' && turn.plan && !isRefused ? wordsOf(turn.plan) : '';
    if (!plan) return finish('done');
    turn.planAsk = newId();
    tell({ type: 'ask', askId: turn.planAsk, ask: { kind: 'plan', text: plan } });
  }
  function finish(how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }): void {
    asking.withdraw();
    if (turn?.planAsk) tell({ type: 'ask-over', askId: turn.planAsk, answer: null });
    hear({ type: 'over', how, ...(error && { error }), ...(turn?.used && { used: turn.used }) });
    turn = null;
    if (how === 'stopped') for (const conversation of busy) over.add(conversation);
  }

  async function heardHook(event: Event, input: HookInput, gone: AbortSignal): Promise<object> {
    const { conversationId: conversation, rootConversationId: root = conversation } = input;
    if (shutting) return event === 'PreToolUse' ? deny('This chat is closed.') : {};
    if (root !== session) {
      // Nothing of another conversation comes into the chat. But what is closed to this chat, its program opens there neither.
      const call = event === 'PreToolUse' ? calledIn(input.toolCall) : null;
      return call && (isForUs(actIn(call)) || isOfOurs(call)) ? deny(closedWords) : {};
    }
    const isHelpers = conversation !== session;
    if (isHelpers && !helpers.has(conversation) && typeof input.transcriptPath === 'string') helpers.set(conversation, transcriptOf(input.transcriptPath));
    look();
    if (event === 'PreToolUse') return over.has(conversation) ? deny('The person has stopped this.') : before(input, isHelpers, gone);
    if (event === 'PostToolUse') {
      const own = String(fieldsOf(input.toolCall).id);
      const id = isHelpers ? `${conversation}:${own}` : own;
      if (running.delete(id)) update(resultOf(id, { status: input.error ? 'ERROR' : 'DONE', ...(typeof input.error === 'string' && input.error && { error: input.error }) }));
      settle(id);
      const answer = answers.get(id);
      return answers.delete(id) ? { overwriteResult: answer } : {};
    }
    if (isHelpers && event === 'Stop') {
      over.delete(conversation);
      busy.delete(conversation);
      return {};
    }
    if (isHelpers) {
      busy.add(conversation);
      return over.has(conversation) ? { terminationBehavior: 'terminate' } : {};
    }
    if (event === 'Stop') {
      isWorking = false;
      ended = { at: Date.now(), reason: String(input.terminationReason ?? ''), error: String(input.error ?? ''), isIdle: input.fullyIdle !== false };
      return {};
    }
    [isWorking, heardAt, ended] = [true, Date.now(), null];
    // A subagent that ends still wakes its agent, again and again until it was heard: it may say a word to that and do nothing (`before`).
    if (isStopped) return { injectSteps: [{ systemMessage: { systemMessage: 'The person has stopped this work. Do nothing more until they write again.' } }] };
    const news = waiting.splice(0);
    given.push(...news);
    const injectSteps = [...(ahead ? [{ systemMessage: { systemMessage: ahead } }] : []), ...news.map(({ words }) => ({ userMessage: words }))];
    ahead = '';
    return injectSteps.length ? { injectSteps } : {};
  }

  /** What is chosen over there, by a key or a command, holds for the chat too. */
  function chosenThere({ cycle_mode: mode = '', model: its }: Standing): void {
    const news: { model?: string; effort?: string; permission?: Permission } = {};
    const permission = permissions[mode] ?? (options.permission === 'free' ? 'free' : 'ask');
    if (permission !== options.permission) news.permission = permission;
    if (its?.id) {
      const now = pairOf(its.id);
      if (now.id !== model?.id) tell({ type: 'identity', agentSession: session, model: now.id });
      if (model && now.id !== model.id) news.model = now.id;
      if (model && now.effort && (news.model || now.effort !== model.effort)) news.effort = now.effort;
      model = now;
    }
    if (!Object.keys(news).length) return;
    options = { ...options, ...news };
    if (options.permission !== 'plan') beforePlan = options.permission;
    tell({ type: 'options', ...news });
  }

  function stand(now: Standing, at: number): void {
    if (at < standingAt) return;
    [standing, standingAt] = [now, at];
    if (shutting) return;
    if (now.conversation_id && now.conversation_id !== session) {
      if (!hasLeft) say('left', 'warning', elsewhere);
      hasLeft = true;
      return;
    }
    if (!now.conversation_id) return;
    hasLeft = false;
    chosenThere(now);
    const { context_window_size: size, current_usage: used } = now.context_window ?? {};
    if (turn && size && used) update({ sessionUpdate: 'usage_update', size, used: Object.values(used).reduce((all, one) => all + (Number(one) || 0), 0) });
    if (now.tool_confirmation_pending) {
      const sayThere = () => say('there', 'info', 'The agent asks something that only its own program can show. Answer it in the terminal.');
      if (!through) return isWorking ? sayThere() : undefined;
      if (at < through.at || through.askedAt !== null || through.isOver) return;
      through.askedAt = at;
      // In `auto` the program itself asks for a subagent, on a line that has a key for a yes only: the key for a no would stop its agent.
      if (through.isHelpers) return sayThere();
      asked.get(through.id)?.does.resolve(true);
    } else if (through && through.askedAt !== null) {
      const { id } = through;
      settle(id);
      letNext(id);
    }
  }

  let lookedAt = 0;
  const timer = setInterval(() => {
    look();
    const isIdle = standing?.agent_state === 'idle';
    // A subagent or a command that was ended over there may wake nobody.
    const isBehind = (standing?.task_count ?? 0) > 0 || standing?.subagents?.some(({ status }) => status !== 'completed') === true;
    if (ended && Date.now() - ended.at > lastWordsIn && ((isIdle && standingAt > ended.at) || Date.now() - ended.at > settledAfter)) {
      if (ended.isIdle) conclude();
      else ended = null;
    }
    // No hook tells that a turn was stopped or refused: the log says it, or that nothing goes on although nothing has ended.
    if (isWorking && !ended && isIdle && standingAt > heardAt && (isCut(last) || Date.now() - standingAt > settledAfter)) conclude();
    if (turn && !turn.planAsk && !isWorking && !ended && (turn.stopping || (isIdle && !isBehind && Date.now() - Math.max(standingAt, heardAt) > 2 * settledAfter))) conclude();
    if (typed.length && typedAt && !turn && !isWorking && !ended && isIdle && Date.now() - Math.max(standingAt, typedAt) > settledAfter) pretend();
    handOver();
    if (!isWorking && !ended && standingAt > lookedAt) {
      lookedAt = standingAt;
      void box.look();
    }
  }, lookEvery);

  // ---- What the chat sends

  /** Pictures go by their path like every file: the agent opens them itself. One that is pasted into the box is there a moment later, and nothing says when. */
  const sentOf = (message: Outgoing, isNote = false): Sent =>
    ({ message, isNote, isCalledOff: false, words: [message.text, message.files.map((file) => file.path).join('\n')].filter(Boolean).join('\n\n') });

  /** Into the box, while no question can open there. Where the program has begun to work by itself meanwhile, a hook gives it the words. */
  function toBox(one: Sent): Promise<void> {
    const since = Date.now();
    const work = boxing.then(async () => {
      if (one.isCalledOff) return;
      typed.push(one);
      typedAt = 0;
      const isHeard = () => !typed.includes(one);
      try {
        await gate.alone(() => box.send(one.words, isHeard, () => one.isCalledOff || isWorking));
        look();
        typedAt = Date.now();
      } catch (error) {
        typed = typed.filter((other) => other !== one);
        if (one.isCalledOff || (!isWorking && heardAt < since)) throw error;
        waiting.unshift(one);
      }
    });
    boxing = work.catch(() => {});
    return work;
  }
  /** Nothing came of it: a command that only shows something, or opens a menu. */
  function pretend(): void {
    for (const { message, isNote, isCalledOff } of typed.splice(0)) {
      if (isCalledOff) continue;
      hear({ type: 'begin', ...(!isNote && { person: message }) });
      finish('done');
    }
  }

  let isHandingOver = false;
  /** What nobody could give it by a hook goes into the box as soon as the program is at rest. */
  function handOver(): void {
    const [one] = waiting;
    if (!one || isHandingOver || isWorking || ended || typed.length || hasLeft || isChanging || shutting || turn?.planAsk) return;
    isHandingOver = true;
    waiting.shift();
    toBox(one).catch(() => {
      // Something stands before the box: it is tried again.
      if (!one.isCalledOff && !shutting) waiting.unshift(one);
    }).finally(() => (isHandingOver = false));
  }

  async function send(message: Outgoing): Promise<void> {
    alive();
    if (closing.has(message.text.trim())) throw wouldClose(profile.label);
    if (hasLeft) throw trouble('not-taken', 'Something else is open in the terminal. Close it there and send the message again.');
    const one = sentOf(message);
    if (isWorking || ended || isHandingOver || waiting.length || typed.length) waiting.push(one);
    else await toBox(one);
  }

  async function fold(): Promise<void> {
    alive();
    if (turn || isWorking || ended || isHandingOver || waiting.length || typed.length) throw trouble('busy', 'The context is compacted between two turns');
    if (hasLeft) throw trouble('not-taken', elsewhere);
    hear({ type: 'begin', folding: true });
    await toBox(sentOf({ id: newId(), text: profile.fold!, files: [] }, true));
  }

  async function takeBack(id: string): Promise<boolean> {
    const count = waiting.length;
    waiting = waiting.filter(({ message }) => message.id !== id);
    return waiting.length < count;
  }

  async function stop(): Promise<void> {
    alive();
    // The core has them already.
    waiting = [];
    for (const one of typed) one.isCalledOff = true;
    await boxing;
    look();
    if (turn?.planAsk) return finish('stopped');
    if (!turn && !isWorking) return;
    if (turn) turn.stopping = true;
    isStopped = true;
    asking.withdraw();
    if (!isWorking) return conclude();
    // At rest a second one of these keys would open something else.
    const isAtRest = () => standing?.agent_state === 'idle' && standingAt > heardAt;
    for (let tries = 0; tries < 4 && isWorking; tries++) {
      if (!isAtRest()) await beside.press(escape);
      await until(() => !isWorking || isAtRest(), settledAfter);
      if (isAtRest()) await until(() => !isWorking, 2 * settledAfter);
    }
    if (isWorking) say('stop', 'warning', didNotStop(profile.label));
    else if (turn?.stopping) conclude();
  }

  async function answerPlan(answer: Answer): Promise<void> {
    if (answer.kind !== 'plan') throw trouble('bad-answer', 'A plan is agreed to or sent back');
    const text = [answer.agreed && 'Implement the plan.', answer.note?.trim()].filter(Boolean).join('\n\n');
    tell({ type: 'ask-over', askId: turn!.planAsk!, answer });
    delete turn!.planAsk;
    finish('done');
    if (answer.agreed) {
      const permission = beforePlan;
      await begin({ ...options, permission });
      tell({ type: 'options', permission });
    }
    if (text) await toBox(sentOf({ id: newId(), text, files: [] }, true));
  }

  // ---- The program

  const hooks = await openHooks(folder, { hear: heardHook, stand });
  const box = boxOf(folder, beside);
  furnish(folder, hooks.hooks, start.tools);

  async function show(): Promise<void> {
    let failed: Error | null = null;
    let isOver = false;
    // What the program before may still say of itself is older.
    [standing, standingAt, hasLeft] = [null, Date.now(), false];
    const own = { CINDERTRACK_OWN_EDITOR: environment.VISUAL || environment.EDITOR || 'vi' };
    void beside.show(launchOf(start, { program, store, session, options, folder, title: hooks.title, editor: box.editor, environment: { ...environment, ...own } })).catch((error: Error) => (failed = error)).then(() => {
      isOver = true;
      if (isChanging || shutting) return;
      look();
      [isWorking, ended] = [false, null];
      if (turn) finish('stopped');
    });
    const isReady = () => standing?.conversation_id === session && standing.agent_state === 'idle';
    await until(() => isReady() || isOver, readyWithin);
    if (failed) throw failed;
    if (isOver) throw endedEarly(profile.label);
    if (!standing) throw tooOld(profile.label);
    if (!isReady()) return say('there', 'info', 'The agent asks something that only its own program can show. Answer it in the terminal.');
    if (options.model !== null && model && model.id !== options.model) throw trouble('other-model', `${profile.label} does not take the model ${options.model} and stays with ${model.id}. Nothing was sent.`);
  }

  /** The program takes a mode, a model and an effort when it begins. What stands in its box comes along. */
  async function begin(next: AgentOptions): Promise<void> {
    await boxing;
    const draft = await box.read();
    isChanging = true;
    try {
      await beside.end();
      // Nobody would end what is begun now.
      alive();
      [options, model] = [next, null];
      await show();
    } catch (error) {
      if (draft) say('draft', 'warning', draftLeft(draft));
      throw error;
    } finally {
      isChanging = false;
    }
    if (draft) await box.put(draft);
  }
  async function change(part: Partial<AgentOptions>): Promise<void> {
    alive();
    const next = { ...options, ...part };
    if (agentModes[next.permission] === undefined) throw trouble('no-permission', `${profile.label} has nothing for the chosen permission.`);
    const isSame = agentModes[next.permission] === agentModes[options.permission] && next.model === options.model && next.effort === options.effort;
    if (isSame) options = next;
    else if (turn || isWorking || ended || waiting.length || typed.length || hasLeft) throw atWork(profile.label);
    else {
      const offered = next.model === null || next.model === options.model ? [] : await modelsOf(profile, profile.abilities, start.environment);
      if (offered.length && !offered.some(({ id }) => id === next.model)) throw trouble('no-model', `${profile.label} does not offer the model ${next.model}.`);
      await begin(next);
    }
    if (options.permission !== 'plan') beforePlan = options.permission;
  }

  function close(): Promise<void> {
    if (shutting) return shutting;
    const isBusy = isWorking;
    look();
    if (turn) finish('stopped');
    asking.withdraw();
    clearInterval(timer);
    return shutting = (async () => {
      gate.clear();
      // One that is cut off would be taken up again by the next program of the person that begins.
      if (isBusy) {
        await beside.press(escape);
        await until(() => standing?.agent_state === 'idle', settledAfter);
      }
      await beside.end();
      hooks.close();
      rmSync(folder, { recursive: true, force: true });
    })();
  }

  try {
    await show();
  } catch (error) {
    await close();
    throw error;
  }
  return {
    send, stop, fold, takeBack, change, close,
    steer: send,
    async answer(askId, answer) {
      if (turn?.planAsk === askId) await answerPlan(answer);
      else asking.answer(askId, answer);
    },
    async forget(choiceId) { asking.forget(choiceId); },
  };
}
