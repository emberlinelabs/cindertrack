import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import type { AgentOptions, Outgoing, Permission, Printed, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { bringsOf, foldersFrom, mayLoad } from '../brings.ts';
import type { Beside, LiveAgent, ModelChoice } from '../contract.ts';
import { inFence } from '../fence.ts';
import { pictureOf } from '../pictures.ts';
import { printedOf, shellOf } from '../printed.ts';
import { wordsFor } from './account.ts';
import { readAsk, type OpenAsk } from './asks.ts';
import { turnEndingWith } from './cut.ts';
import { errorOf, forget, fresh, gone, ourName, planOver, read, signIn, type Awaited, type News, type State } from './events.ts';
import { accountOf } from './find.ts';
import { modelsOf, ownDefaults } from './models.ts';
import { serversIn } from './once.ts';
import { faultOf, settingsOf, threadParams, turnParams, type Defaults } from './options.ts';
import { pictureKeeper } from './pictures.ts';
import { codexPlaces } from './places.ts';
import type { Request } from './rpc.ts';
import { codexIn, startServer, trouble, type Server } from './server.ts';
import { leavesFor, placeFor, programOn, standingIn } from './shared.ts';

/** As much as Codex itself takes. */
const mostTexts = 32 * 1024;
const stopLimitMs = 10_000;
/** A command may write a thousand lines a second. */
const outputEveryMs = 300;

const ThreadSchema = z.object({ thread: z.object({ id: z.string() }), model: z.string(), reasoningEffort: z.string().nullish(), activePermissionProfile: z.object({ id: z.string() }).nullish() });
const GoalSchema = z.object({ goal: z.looseObject({ tokensUsed: z.number() }).nullish() });
const TerminalsSchema = z.object({ data: z.array(z.object({ itemId: z.string() })) });

/** What waits for the turn to end. `own`: words of the person that already stand elsewhere, such as the note of an answer. */
type Waiting = { kind: 'message'; message: Outgoing } | { kind: 'goal'; message: Outgoing } | { kind: 'own'; text: string } | { kind: 'fold' };
type Heard = { news: News } | { request: Request };
type Asked = OpenAsk & { requestId: Request['id']; thread: string | undefined };

export async function open(start: StartInput, tell: (event: AgentEvent) => void, beside?: Beside): Promise<LiveAgent> {
  if (!existsSync(start.folder)) throw trouble('no-folder', `There is no folder ${start.folder}`);
  const chat = new Chat(start, tell, beside);
  await chat.begin();
  return {
    send: (message) => chat.send(message),
    steer: (message) => chat.steer(message),
    stop: () => chat.stop(),
    answer: (askId, answer) => chat.answer(askId, answer),
    change: (options) => chat.change(options),
    fold: () => chat.fold(),
    cap: (tokens) => chat.cap(tokens),
    takeBack: (messageId) => chat.takeBack(messageId),
    stopBackground: (id) => chat.stopBackground(id),
    printed: (id) => chat.printed(id),
    close: () => chat.close(),
  };
}

/**
 * Whether Codex takes along what the folder and those above it bring, told anew with each process. Left to itself it trusts every folder it may
 * write in, starts all of that at once, and writes the trust into the person's own settings.
 */
function trustIn({ folder, environment, agreed }: StartInput): { projects: Record<string, { trust_level: 'trusted' | 'untrusted' }>; texts: string } {
  const home = environment.HOME ?? os.homedir();
  const isTrusted = mayLoad(bringsOf(codexPlaces, folder, { home, environment }), agreed);
  const folders = foldersFrom(folder, home);
  const projects = Object.fromEntries([folder, ...folders].map((place) => [place, { trust_level: isTrusted ? 'trusted' as const : 'untrusted' as const }]));
  return { projects, texts: isTrusted ? '' : textsIn(folders) };
}

/** Without trust Codex leaves the project's instructions out as well. They are text, so we hand them over: those further up first, as Codex would. */
function textsIn(folders: string[]): string {
  const top = folders.findIndex((folder) => existsSync(path.join(folder, '.git')));
  const files = folders.slice(0, top < 0 ? 1 : top + 1).reverse().flatMap((folder) => ['AGENTS.override.md', 'AGENTS.md'].map((name) => path.join(folder, name)).filter((file) => statSync(file, { throwIfNoEntry: false })?.isFile()).slice(0, 1));
  return files.map((file) => `Instructions of this project, from ${file}:\n\n${readFileSync(file, 'utf8')}`).join('\n\n').slice(0, mostTexts);
}

/** With `handsOff`: tools of servers are never in the first request, and the one for patches always is (0.180). */
const whereTools = 'You find the remote tools with tool_search, by the word "remote". Your own apply_patch reaches no file here.';

class Chat {
  #start: StartInput;
  #pass: (event: AgentEvent) => void;
  /** The terminal in which Codex's own program goes on with this thread too. */
  #beside: Beside | undefined;
  /** Other threads the person has begun over there. */
  #left = new Set<string>();
  /** As Codex said last, for a chat that has chosen none. Null: it takes one by itself. */
  #effortThere: string | null = null;
  #server!: Server;
  #state!: State;
  #options: AgentOptions;
  /** What to go on with when a plan is agreed to. */
  #beforePlan: Permission = 'ask';
  #defaults!: Defaults;
  #models: ModelChoice[] = [];
  #signedIn = true;
  #cap: number | null;
  /** Goes ahead of the first message: a thread that is taken up again hears no instructions. */
  #told: string | undefined;
  #keepPicture!: ReturnType<typeof pictureKeeper>;

  /** What Codex says is taken in one after the other, requests too: a request for a change needs the item before it. */
  #line: Heard[] = [];
  #isReading = false;
  #asks = new Map<string, Asked>();
  #waiting: Waiting[] = [];
  #stopAsked = false;
  #stopTimer: NodeJS.Timeout | undefined;
  #gone: Error | null = null;
  #closing: Promise<void> | null = null;

  constructor(start: StartInput, pass: (event: AgentEvent) => void, beside: Beside | undefined) {
    this.#start = start;
    this.#beside = beside;
    this.#pass = pass;
    this.#options = start.options;
    if (start.options.permission !== 'plan') this.#beforePlan = start.options.permission;
    this.#cap = start.tokenCap ?? null;
    // One that was begun without our words, or with others, has not heard these.
    this.#told = [start.resume && start.prefaceTold === false && start.preface, start.told].filter(Boolean).join('\n\n') || undefined;
  }

  async begin(): Promise<void> {
    const { folder, options, resume, skills, preface, as, moreArgs = [], fence } = this.#start;
    const environment = options.permission === 'fenced' && fence ? (inFence(fence, this.#start.environment) as Record<string, string>) : this.#start.environment;
    const { projects, texts } = trustIn(this.#start);
    const instructions = [as?.words, texts, preface, this.#start.handsOff && whereTools].filter(Boolean).join('\n\n');
    const args = ['-c', `projects={${Object.entries(projects).map(([place, { trust_level }]) => `${JSON.stringify(place)}={trust_level="${trust_level}"}`).join()}}`, ...moreArgs];
    const place = this.#beside && placeFor(this.#start.scratch);
    this.#server = await startServer({ environment, folder, args, socket: place?.socket }, {
      asked: (request) => this.#hear({ request }),
      news: (method, params) => this.#hear({ news: { method, params } }),
      ended: (why) => this.#ended(why),
    });
    try {
      const { rpc } = this.#server;
      const account = await accountOf(rpc);
      this.#signedIn = account.signedIn;
      if (skills.length) await rpc.request('skills/extraRoots/set', { extraRoots: skills.map((skill) => skill.folder) });
      if (this.#start.handsOff) this.#start = { ...this.#start, serversOff: await serversIn(rpc) };
      const params = threadParams(this.#start, projects);
      const answer = !resume ? rpc.request('thread/start', { ...params, ...(instructions && { developerInstructions: instructions }) })
        : resume.asNew || resume.upTo ? this.#branch(resume, params)
          : rpc.request('thread/resume', { ...params, threadId: resume.agentSession, excludeTurns: true });
      const { thread, model, reasoningEffort, activePermissionProfile } = ThreadSchema.parse(await answer.catch((error) => { throw resumeTrouble(error); }));
      // An older Codex knows no names: it has the plain sandboxes, which let everything be read.
      if (!activePermissionProfile) this.#start = { ...this.#start, closed: [] };
      if (options.permission === 'fenced' && !('permissions' in params && activePermissionProfile?.id === params.permissions)) throw trouble('no-fence', 'No fence could be put around the agent, so it was not started.');
      const answered = { model, effort: reasoningEffort ?? null };
      this.#effortThere = answered.effort;
      // Where something was chosen, now or earlier in this thread, the answer tells that and not what Codex takes by itself.
      this.#defaults = (options.model || options.effort || resume ? await ownDefaults(rpc, folder, as?.settings) : null) ?? answered;
      // Only a choice of the person has to be checked, and only OpenAI's own list says what there is.
      if (account.isOpenai && (options.model || options.effort || options.fast)) await this.#check(options);
      this.#keepPicture = pictureKeeper(environment, thread.id);
      const now = options.model ? model : this.#defaults.model;
      this.#state = fresh(thread.id, now, place !== undefined);
      this.#tell({ type: 'identity', agentSession: thread.id, model: now });
      await rpc.request('thread/settings/update', { threadId: thread.id, ...settingsOf(options, this.#start, this.#defaults, this.#models) });
      if (resume) {
        const { goal } = GoalSchema.parse(await rpc.request('thread/goal/get', { threadId: thread.id }));
        if (goal) this.#line.unshift({ news: { method: 'thread/goal/updated', params: { threadId: thread.id, goal } } });
        // It may have been cleared in Codex's own program meanwhile, where nobody of ours listened.
        else this.#tell({ type: 'native-goal', text: null });
        if (goal && this.#cap !== null) await rpc.request('thread/goal/set', { threadId: thread.id, tokenBudget: goal.tokensUsed + this.#cap });
      }
      void this.#readLine();
      if (this.#beside && place) this.#show(this.#beside, programOn(codexIn(environment)!, [...args, ...wordsFor(environment)], place.socket, thread.id, environment), place.clear);
    } catch (error) {
      place?.clear();
      this.#closing = this.#server.end();
      await this.#closing;
      throw error;
    }
  }

  /** When it ends, the chat is given back by the core, which begins the next process without it. */
  #show(beside: Beside, run: Parameters<Beside['show']>[0], clear: () => void) {
    beside.show(run).catch((error: Error) => this.#tell({ type: 'said', itemId: newId(), level: 'warning', text: error.message })).finally(clear);
  }

  /** Going on from an earlier row is a branch too: the old thread keeps what the person took back. */
  async #branch({ agentSession: threadId, upTo }: NonNullable<StartInput['resume']>, params: object) {
    const { rpc } = this.#server;
    const lastTurnId = upTo && await turnEndingWith(rpc, threadId, upTo);
    return rpc.request('thread/fork', { ...params, threadId, ...(lastTurnId && { lastTurnId }), excludeTurns: true, deferGoalContinuation: true });
  }

  async #check(options: AgentOptions) {
    if (!this.#models.length) this.#models = await modelsOf(this.#server.rpc);
    const fault = faultOf(options, this.#defaults, this.#models);
    if (fault) throw trouble('bad-options', fault);
  }

  // Telling

  /** The newest output of running commands, told now and then instead of with each line. */
  #held = new Map<string, AgentEvent>();
  #heldTimer: NodeJS.Timeout | undefined;

  #tell(event: AgentEvent) {
    if (this.#closing) return;
    if (event.type === 'act') {
      if (event.state === 'running' && event.output) {
        this.#held.set(event.itemId, event);
        this.#heldTimer ??= setTimeout(() => this.#tellHeld(), outputEveryMs);
        return;
      }
      this.#held.delete(event.itemId);
    } else if (event.type === 'turn-over' || event.type === 'background') this.#tellHeld();
    this.#pass(event);
  }
  #tellHeld() {
    clearTimeout(this.#heldTimer);
    this.#heldTimer = undefined;
    const events = [...this.#held.values()];
    this.#held.clear();
    for (const event of events) this.#pass(event);
  }
  #take({ state, events }: { state: State; events: AgentEvent[] }) {
    this.#state = state;
    for (const event of events) this.#tell(event);
  }

  // Hearing

  #hear(one: Heard) {
    this.#line.push(one);
    if (this.#state) void this.#readLine();
  }
  async #readLine() {
    if (this.#isReading) return;
    this.#isReading = true;
    while (this.#line.length && !this.#gone && !this.#closing) {
      const one = this.#line.shift()!;
      try {
        if ('request' in one) this.#asked(one.request);
        else await this.#read(one.news);
      } catch (error) {
        // One piece nobody foresaw must not end the chat.
        this.#tell({ type: 'said', itemId: newId(), level: 'warning', text: `Something Codex said could not be read: ${(error as Error).message}` });
        if ('request' in one) this.#server.rpc.refuse(one.request.id, -32603, 'Could not be read');
      }
    }
    this.#isReading = false;
  }

  async #read(news: News) {
    const params = (news.params ?? {}) as { threadId?: unknown; requestId?: Request['id']; turn?: { status?: string } | null };
    // As it is read: an end that names no thread is that of our own.
    const thread = typeof params.threadId === 'string' ? params.threadId : this.#state.thread;
    if (news.method === 'serverRequest/resolved') return this.#settledElsewhere(params.requestId);
    if (this.#beside && (this.#left.has(thread) || this.#isAbout(news))) return;
    let alive: ReadonlySet<string> = new Set();
    if (news.method === 'turn/completed') alive = await this.#commandsLeft(thread, params.turn?.status === 'interrupted');
    if (this.#gone || this.#closing) return;
    // The turn a question belongs to is over, and with it the question.
    if (news.method === 'turn/completed') for (const [askId, ask] of [...this.#asks]) if (ask.thread === thread) this.#closeAsk(askId, null);
    const { goal } = this.#state;
    this.#take(read(this.#state, news, { now: Date.now(), alive, keepPicture: this.#keepPicture, plans: this.#options.permission === 'plan' }));
    if (news.method === 'thread/goal/updated' && this.#state.goal !== goal) this.#capGoal();
    if (news.method === 'turn/started' && this.#stopAsked && this.#state.turn) void this.#interrupt();
    if (!this.#state.turn) {
      clearTimeout(this.#stopTimer);
      if (!this.#state.awaits) this.#stopAsked = false;
    }
    // It throws only when Codex is gone, which is told elsewhere.
    this.#next().catch(() => {});
  }

  /** What only a thread with two clients tells. */
  #isAbout(news: News): boolean {
    const { thread, model } = this.#state;
    const other = leavesFor(news, thread);
    if (other !== null) this.#left.add(other);
    if (other !== null && this.#left.size === 1) {
      this.#tell({ type: 'said', itemId: newId(), level: 'warning', text: 'The terminal has gone on to another conversation. What is said there does not come into this chat. Close the terminal and open it again to have this one back.' });
    }
    const now = standingIn(news, thread);
    if (!now) return false;
    const before = this.#options;
    const own = turnParams(before, this.#start, this.#defaults, this.#models);
    const effort = own.effort ?? this.#effortThere;
    this.#effortThere = now.effort;
    const change: { model?: string; effort?: string; fast?: boolean; permission?: Permission } = {
      ...(now.model !== own.model && { model: now.model }), ...(now.effort !== null && now.effort !== effort && { effort: now.effort }),
      ...(now.fast !== before.fast && { fast: now.fast }), ...(now.permission !== before.permission && { permission: now.permission }),
    };
    if (Object.keys(change).length === 0) return true;
    this.#options = { ...before, ...change };
    if (change.permission && change.permission !== 'plan') this.#beforePlan = change.permission;
    this.#tell({ type: 'options', ...change });
    if (now.model !== model) {
      this.#state = { ...this.#state, model: now.model };
      this.#tell({ type: 'identity', agentSession: thread, model: now.model });
    }
    return true;
  }

  async printed(id: string): Promise<Printed | null> {
    const open = this.#state.acts[id];
    if (open?.act.kind !== 'run') return null;
    // Codex has a field for the number of its shell, and leaves it empty.
    const pid = this.#server.pid === undefined ? undefined : shellOf(this.#server.pid, open.act.command);
    const { text = '', cut } = open.output ?? {};
    const printed = await printedOf({ text, pid });
    if (!printed || printed.file) return printed;
    // Between two turns Codex sends nothing of it, and with its end all of it.
    const isTold = open.thread === this.#state.thread ? this.#state.turn : this.#state.helpers[open.thread]?.turnId;
    return { ...printed, ...(cut && { cut }), ...(!isTold && { untold: true }) };
  }

  /** What Codex still runs at the end of a turn. Stopping a turn leaves its command running: it is ended here, but not what ran on before. */
  async #commandsLeft(threadId: string, wasStopped: boolean): Promise<ReadonlySet<string>> {
    const open = Object.entries(this.#state.acts).filter(([, { act, thread }]) => act.kind === 'run' && thread === threadId);
    if (!open.length) return new Set();
    const { rpc } = this.#server;
    const listed = await rpc.request('thread/backgroundTerminals/list', { threadId }, 5_000).then((answer) => TerminalsSchema.parse(answer).data, () => []);
    const alive = new Set(listed.map(({ itemId }) => itemId));
    if (wasStopped) {
      await Promise.all(open.filter(([id, { background }]) => alive.has(id) && !background)
        .map(([, { processId }]) => rpc.request('thread/backgroundTerminals/terminate', { threadId, processId }, 5_000).catch(() => {})));
    }
    return alive;
  }

  #asked(request: Request) {
    const { rpc } = this.#server;
    const { threadId, itemId } = (request.params ?? {}) as { threadId?: string; itemId?: string };
    const helper = threadId ? this.#state.helpers[threadId] : undefined;
    const isHelper = threadId !== undefined && threadId !== this.#state.thread;
    const read = readAsk(request, {
      ...(itemId && { act: this.#state.acts[itemId]?.act, verdict: this.#state.verdicts[itemId] }),
      ...(isHelper && { helper: helper?.act.agent ?? helper?.act.title ?? 'helper' }),
    });
    // Both clients are asked, and whoever answers first has answered: so nothing is refused here that the other can show.
    if (this.#beside && (!read || 'undrawable' in read)) return this.#tell({ type: 'said', itemId: newId(), level: 'info', text: 'The agent asks something that only its own program can show. Answer it in the terminal.' });
    if (!read) return rpc.refuse(request.id, -32601, 'Not supported');
    if ('undrawable' in read) {
      rpc.answer(request.id, read.result);
      return this.#tell({ type: 'said', itemId: newId(), level: 'warning', text: read.undrawable });
    }
    const { permission } = this.#options;
    if (read.isToolCall && (permission === 'free' || permission === 'read')) {
      return rpc.answer(request.id, read.reply({ kind: 'choice', choiceId: permission === 'free' ? 'accept' : 'decline' }));
    }
    const askId = newId();
    this.#asks.set(askId, { ...read, requestId: request.id, thread: threadId });
    this.#tell({ type: 'ask', askId, ...(itemId && this.#state.acts[itemId] && { itemId }), ask: read.ask });
  }
  #settledElsewhere(requestId: Request['id'] | undefined) {
    for (const [askId, ask] of this.#asks) if (ask.requestId === requestId) this.#closeAsk(askId, null);
  }
  #closeAsk(askId: string, answer: Answer | null) {
    this.#asks.delete(askId);
    this.#tell({ type: 'ask-over', askId, answer });
  }
  #refuseAll() {
    for (const [askId, { requestId, refusal }] of [...this.#asks]) {
      if ('error' in refusal) this.#server.rpc.refuse(requestId, -32000, refusal.error);
      else this.#server.rpc.answer(requestId, refusal.result);
      this.#closeAsk(askId, null);
    }
  }

  // Turns

  #here() {
    if (this.#gone) throw this.#gone;
    if (this.#closing) throw trouble('closed', 'This chat is closed');
  }
  /** Codex takes a message sent into a running turn and forgets it when that turn is stopped: so it waits here. */
  async #enqueue(one: Waiting) {
    this.#here();
    this.#waiting.push(one);
    await this.#next();
  }
  async #next(): Promise<void> {
    if (this.#gone || this.#closing || this.#state.turn || this.#state.awaits) return;
    const one = this.#waiting.shift();
    if (!one) return;
    this.#stopAsked = false;
    if (one.kind === 'fold') return this.#ask({ kind: 'fold' }, 'thread/compact/start', {});
    if (one.kind === 'goal') {
      const objective = one.message.text.replace(/^\/goal\s+/, '');
      const origin = one.message.from === 'app' ? null : 'user';
      return this.#ask({ kind: 'message', silent: one.message }, 'thread/goal/set', { objective, status: 'active', origin, tokenBudget: this.#cap }, one.message);
    }
    const message: Outgoing = one.kind === 'message' ? one.message : { id: newId(), text: one.text, files: [] };
    const isOurs = message.from === 'app';
    if (one.kind === 'own') this.#keepUnsaid(message.id);
    if (one.kind === 'message' && !isOurs) this.#state = { ...this.#state, sent: { ...this.#state.sent, [message.id]: message } };
    const params = turnParams(this.#options, this.#start, this.#defaults, this.#models);
    const ahead = one.kind === 'message' ? this.#told : undefined;
    const awaits: Awaited = one.kind === 'own' && this.#options.permission !== 'plan' ? { kind: 'own' } : { kind: 'message', plan: this.#options.permission === 'plan', ...(isOurs && { silent: message }) };
    if (params.model !== this.#state.model) {
      this.#state = { ...this.#state, model: params.model };
      this.#tell({ type: 'identity', agentSession: this.#state.thread, model: params.model });
    }
    await this.#ask(awaits, 'turn/start', { ...params, ...(isOurs ? { input: [], toolOutput: { name: ourName, namespace: null, output: [ahead, textFor(message)].filter(Boolean).join('\n\n'), kind: 'automation' } } : { clientUserMessageId: message.id, input: [...(ahead ? [{ type: 'text', text: ahead, text_elements: [] }] : []), ...inputOf(message)] }) }, one.kind === 'message' ? message : undefined);
  }
  /** Asks Codex for something that becomes a turn. When it refuses, the chat shows a failed turn that says why. */
  async #ask(awaits: Awaited, method: string, params: object, message?: Outgoing): Promise<void> {
    this.#state = { ...this.#state, awaits };
    try {
      if (!this.#signedIn) this.#signedIn = (await accountOf(this.#server.rpc)).signedIn;
      if (!this.#signedIn) throw trouble('unauthorized', `Codex is not signed in.\n${signIn}`);
      await this.#server.rpc.request(method, { threadId: this.#state.thread, ...params });
      if (message && method === 'turn/start') this.#told = undefined;
    } catch (error) {
      this.#here();
      const { code, message: text } = error as Error & { code?: unknown };
      const turnId = newId();
      this.#state = { ...this.#state, awaits: null };
      this.#tell({ type: 'turn-began', turnId });
      if (message) this.#tell({ type: 'words', itemId: message.id, who: 'person', full: message.text, ...(message.files.length > 0 && { files: message.files }) });
      if (this.#stopAsked) this.#tell({ type: 'turn-over', turnId, how: 'stopped' });
      else this.#tell({ type: 'turn-over', turnId, how: 'failed', error: typeof code === 'string' ? { code, text } : errorOf({ message: text }) });
      await this.#next();
    }
  }

  async send(message: Outgoing) {
    const [, goal] = /^\/goal(?:\s+([\s\S]*\S))?\s*$/.exec(message.text) ?? [];
    if (goal === 'pause' || goal === 'resume' || goal === 'clear') return this.#steerGoal(goal, message);
    await this.#enqueue(goal ? { kind: 'goal', message } : { kind: 'message', message });
  }
  async #steerGoal(what: 'pause' | 'resume' | 'clear', message: Outgoing) {
    this.#here();
    this.#tell({ type: 'words', itemId: message.id, who: 'person', full: message.text });
    const threadId = this.#state.thread;
    if (what === 'clear') await this.#server.rpc.request('thread/goal/clear', { threadId });
    else await this.#server.rpc.request('thread/goal/set', { threadId, status: what === 'pause' ? 'paused' : 'active' });
  }

  async steer(message: Outgoing) {
    this.#here();
    const { turn } = this.#state;
    // Steering has only a person's voice: what the app says waits for a turn of its own.
    if (!turn || turn.askId || turn.folds || message.from === 'app') return this.send(message);
    this.#state = { ...this.#state, sent: { ...this.#state.sent, [message.id]: message } };
    try {
      await this.#server.rpc.request('turn/steer', { threadId: this.#state.thread, expectedTurnId: turn.id, clientUserMessageId: message.id, input: inputOf(message) });
    } catch {
      // The turn has ended meanwhile, or is of a kind that cannot be steered.
      await this.send(message);
    }
  }

  /** What was steered into a turn is out of reach, also while Codex has not read it. */
  async takeBack(messageId: string) {
    const at = this.#waiting.findIndex((one) => 'message' in one && one.message.id === messageId);
    if (at >= 0) this.#waiting.splice(at, 1);
    return at >= 0;
  }

  async stop() {
    this.#here();
    this.#waiting = [];
    const { rpc } = this.#server;
    const { turn, awaits, helpers } = this.#state;
    if (!turn && !awaits) return;
    this.#stopAsked = true;
    await this.#restGoal();
    this.#refuseAll();
    if (this.#state.turn?.askId) {
      this.#stopAsked = false;
      return this.#take(planOver(this.#state, null, 'stopped'));
    }
    await Promise.all(Object.entries(helpers).map(([threadId, { turnId }]) => turnId && rpc.request('turn/interrupt', { threadId, turnId }).catch(() => {})));
    // Not begun yet: it is stopped as soon as it has.
    if (this.#state.turn) await this.#interrupt();
  }
  /** An active goal would begin the next turn by itself. */
  async #restGoal() {
    if (this.#state.goalActive) await this.#server.rpc.request('thread/goal/set', { threadId: this.#state.thread, status: 'paused' }).catch(() => {});
  }
  async #interrupt() {
    const { thread, turn } = this.#state;
    if (!turn) return;
    this.#stopAsked = false;
    await this.#restGoal();
    clearTimeout(this.#stopTimer);
    this.#stopTimer = setTimeout(() => {
      this.#wasStopped = true;
      void this.#server.end().then(() => this.#ended(trouble('agent-gone', 'Codex did not stop and was ended')));
    }, stopLimitMs);
    // It may have ended in this very moment.
    await this.#server.rpc.request('turn/interrupt', { threadId: thread, turnId: turn.id }).catch(() => {});
  }
  #wasStopped = false;

  async answer(askId: string, answer: Answer) {
    this.#here();
    const note = 'note' in answer ? answer.note?.trim() : undefined;
    if (this.#state.turn?.askId === askId) {
      if (answer.kind !== 'plan') throw trouble('bad-answer', 'A plan is agreed to or sent back');
      const permission = this.#beforePlan;
      const goesOn = answer.agreed && this.#options.permission === 'plan';
      if (goesOn) this.#options = { ...this.#options, permission };
      if (answer.agreed) this.#waiting.unshift({ kind: 'own', text: ['Implement the plan.', note].filter(Boolean).join('\n\n') });
      else if (note) this.#waiting.unshift({ kind: 'own', text: note });
      this.#take(planOver(this.#state, answer, 'done'));
      if (goesOn) this.#tell({ type: 'options', permission });
      return this.#next();
    }
    const ask = this.#asks.get(askId);
    if (!ask) throw trouble('ask-gone', 'This question is not open any more');
    let result: unknown;
    try {
      result = ask.reply(answer);
    } catch (error) {
      throw trouble('bad-answer', (error as Error).message);
    }
    this.#server.rpc.answer(ask.requestId, result);
    this.#closeAsk(askId, ask.shown(answer));
    // No answer of Codex has room for a note.
    if (note) await this.#sayBeside(note);
  }
  #keepUnsaid(id: string) {
    this.#state = { ...this.#state, unsaid: { ...this.#state.unsaid, [id]: true } };
  }
  async #sayBeside(text: string) {
    const { thread, turn } = this.#state;
    const message = { id: newId(), text, files: [] };
    try {
      if (!turn) throw trouble('no-turn', 'The turn is over');
      this.#keepUnsaid(message.id);
      await this.#server.rpc.request('turn/steer', { threadId: thread, expectedTurnId: turn.id, clientUserMessageId: message.id, input: inputOf(message) });
    } catch {
      await this.#enqueue({ kind: 'own', text });
    }
  }

  // The rest

  async change(change: Partial<AgentOptions>) {
    this.#here();
    const options = { ...this.#options, ...change };
    if (this.#models.length || (await accountOf(this.#server.rpc)).isOpenai) await this.#check(options);
    await this.#server.rpc.request('thread/settings/update', { threadId: this.#state.thread, ...settingsOf(options, this.#start, this.#defaults, this.#models) });
    this.#options = options;
    if (options.permission !== 'plan') this.#beforePlan = options.permission;
  }
  fold() {
    return this.#enqueue({ kind: 'fold' });
  }

  async cap(tokens: number | null) {
    this.#here();
    this.#cap = tokens;
    if (this.#state.goal) await this.#setCap(tokens);
  }
  #setCap(tokens: number | null) {
    // Codex counts from the beginning of the goal.
    return this.#server.rpc.request('thread/goal/set', { threadId: this.#state.thread, tokenBudget: tokens === null ? null : this.#state.goalUsed + tokens });
  }
  /** A goal Codex set itself, or one from before, gets our cap as well. */
  #capGoal() {
    if (this.#cap === null || !this.#state.goal || this.#state.goalCap !== null) return;
    void this.#setCap(this.#cap).catch((error: Error) => this.#gone ?? this.#tell({ type: 'said', itemId: newId(), level: 'warning', text: `The cap could not be set: ${error.message}` }));
  }

  async stopBackground(id: string) {
    this.#here();
    const open = this.#state.acts[id];
    if (!open) throw trouble('background-gone', 'This does not run any more');
    const { rpc } = this.#server;
    if (open.act.kind === 'helper') {
      const [threadId, helper] = Object.entries(this.#state.helpers).find(([, { itemId }]) => itemId === id) ?? [];
      if (helper?.turnId) await rpc.request('turn/interrupt', { threadId, turnId: helper.turnId });
      else this.#take(forget(this.#state, id));
      return;
    }
    const { terminated } = await rpc.request('thread/backgroundTerminals/terminate', { threadId: open.thread, processId: open.processId }) as { terminated: boolean };
    if (!terminated) this.#take(forget(this.#state, id));
  }

  /** The process is gone without having been told to. */
  #ended(why: Error) {
    if (this.#gone || this.#closing) return;
    clearTimeout(this.#stopTimer);
    if (this.#state) {
      for (const askId of [...this.#asks.keys()]) this.#closeAsk(askId, null);
      this.#take(gone(this.#state, this.#wasStopped || this.#stopAsked ? 'stopped' : 'failed', { code: 'agent-gone', text: why.message }));
    }
    this.#gone = why;
  }

  async close() {
    if (!this.#closing) {
      clearTimeout(this.#stopTimer);
      if (!this.#gone) {
        this.#refuseAll();
        this.#take(gone(this.#state, 'stopped'));
      }
      this.#tellHeld();
      // First its own program, or it would tell the person that Codex is gone.
      this.#closing = Promise.resolve(this.#beside?.end()).then(() => this.#server.end());
    }
    await this.#closing;
  }
}

function resumeTrouble(error: Error) {
  if (/active writer/.test(error.message)) return trouble('open-elsewhere', 'This chat is open in another Codex. Close it there, or go on in a branch of it.');
  if (/no rollout found|not found/.test(error.message)) return trouble('no-session', 'Codex does not have this chat any more');
  return error;
}

const textFor = ({ text, files }: Outgoing, named = files) =>
  [text || 'See the attached files.', named.length > 0 && `Attached files:\n${named.map((file) => `- ${file.path}`).join('\n')}`].filter(Boolean).join('\n\n');

function inputOf(message: Outgoing) {
  const pictures = message.files.filter((file) => pictureOf(file) !== null);
  const others = message.files.filter((file) => !pictures.includes(file));
  return [{ type: 'text', text: textFor(message, others), text_elements: [] }, ...pictures.map((file) => ({ type: 'localImage', path: file.path }))];
}
