import { z } from 'zod';

import type { Outgoing } from '../../protocol/commands.ts';
import type { Act, AgentEvent, Answer, BackgroundItem, Output, Stands } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { isKeyOver } from '../why.ts';
import { cut, filesOf, meaningOf, type KeepPicture, type Meaning } from './items.ts';

/** News of `codex app-server`, turned into events. Everything here is a function of the state and one piece of news. */

export interface News { method: string; params: unknown }

interface OpenAct {
  act: Act;
  state: 'running';
  thread: string;
  parent?: string;
  output?: Output;
  /** What `thread/backgroundTerminals/terminate` wants to know. */
  processId?: string;
  /** How many answers of the model there had been when it began. */
  answers: number;
  since: number;
  background: boolean;
}

interface Helper { itemId: string; act: Extract<Act, { kind: 'helper' }>; parent?: string; turnId: string | null }

/** What was asked of Codex and has not begun yet. `silent`: Codex does not echo the message, as with a goal. */
export type Awaited = { kind: 'message'; plan?: boolean; silent?: Outgoing } | { kind: 'own' } | { kind: 'fold' };

type Limit = Extract<AgentEvent, { type: 'limits' }>['limits'][number];

const goalStands = new Map<string, Stands>([['active', 'at-work'], ['paused', 'paused'], ['blocked', 'stuck'], ['usageLimited', 'stuck'], ['budgetLimited', 'stuck'], ['complete', 'reached']]);

export interface State {
  thread: string;
  model: string | null;
  awaits: Awaited | null;
  turn: { id: string; planMode: boolean; folds: boolean; plan: { id: string; text: string } | null; askId: string | null } | null;
  /** Codex's own program works on this thread too (`shared.ts`): words that did not come from here are the person's. */
  isShared: boolean;
  /** Ids of what was said from here and does not stand in the chat, where others say something too. */
  unsaid: Record<string, true>;
  /** Messages on their way, by the id their echo carries. */
  sent: Record<string, Outgoing>;
  acts: Record<string, OpenAct>;
  /** Acts whose end was told without Codex: a late end of theirs is not told again. */
  closed: Record<string, true>;
  helpers: Record<string, Helper>;
  names: Record<string, string>;
  /** News of threads whose helper is not known yet. */
  early: Record<string, News[]>;
  answers: Record<string, number>;
  totals: Record<string, number>;
  verdicts: Record<string, string>;
  limits: Record<string, Limit>;
  goal: string | null;
  goalActive: boolean;
  goalUsed: number;
  goalCap: number | null;
  warned: Record<string, true>;
}

export function fresh(thread: string, model: string | null, isShared = false): State {
  return {
    thread, model, isShared, unsaid: {}, awaits: null, turn: null, sent: {}, acts: {}, closed: {}, helpers: {}, names: {}, early: {}, answers: {}, totals: {},
    verdicts: {}, limits: {}, goal: null, goalActive: false, goalUsed: 0, goalCap: null, warned: {},
  };
}

export interface Help {
  now: number;
  /** The commands of this thread that Codex still lists as running. Asked for only at the end of a turn. */
  alive: ReadonlySet<string>;
  keepPicture: KeepPicture;
  /** The chat only plans now, also in a turn that was begun elsewhere. */
  plans?: boolean;
}
type Step = { state: State; events: AgentEvent[] };

const ErrorSchema = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional(), misalignment: z.looseObject({ detailedExplanation: z.string().nullish() }).nullish().catch(null) });
/** What is said of an end nobody here can read. */
export const unreadEnd = 'Codex ended the turn in a way this CinderTrack does not understand';
const unread = { id: null, status: null, error: { message: unreadEnd } };
/** Never refused, in whatever shape it comes: a turn whose end was let go of would be at work for ever. */
const OverSchema = z.object({ id: z.string().nullable().catch(null), status: z.string().nullable().catch(null), error: ErrorSchema.nullish().catch(unread.error) }).catch(unread)
  .transform(({ id, status, error }) => ({ id, status, error: error ?? (status === 'failed' ? null : unread.error) }));
export const WindowSchema = z.object({ usedPercent: z.number(), windowDurationMins: z.number().nullish(), resetsAt: z.number().nullish() }).nullish();
/** What an organization or a gateway lets one person spend in a month: money or credits, as decimals. */
export const SpendSchema = z.object({ limit: z.string(), used: z.string(), resetsAt: z.number().nullish() }).nullish().catch(null);
/** The limits of one name in one form. Without those that Codex left out this time, and without a spend that has no bound ("unlimited"). */
export function* metersIn({ limitId, primary, secondary, individualLimit, spendControlReached }: { limitId?: string | null; primary?: z.infer<typeof WindowSchema>; secondary?: z.infer<typeof WindowSchema>; individualLimit?: z.infer<typeof SpendSchema>; spendControlReached?: boolean | null }) {
  const before = limitId && limitId !== 'codex' ? `${limitId}:` : '';
  for (const window of [primary, secondary]) if (window?.windowDurationMins) yield { id: before + windowName(window.windowDurationMins), share: window.usedPercent / 100, resetsAt: window.resetsAt, blocked: window.usedPercent >= 100 };
  const share = Number(individualLimit?.used) / Number(individualLimit?.limit);
  // What the plan itself includes may go on when this is spent, so only Codex says whether it holds the chat.
  if (!Number.isNaN(share)) yield { id: `${before}month`, share: Math.min(1, share), resetsAt: individualLimit!.resetsAt, blocked: spendControlReached };
}
const count = z.number().catch(0);

const news = <const M extends string, S extends z.ZodRawShape>(method: M, params: S) =>
  z.object({ method: z.literal(method), params: z.object({ threadId: z.string().nullish(), ...params }) });
const itemId = z.string();
const delta = { itemId, delta: z.string() };
const item = z.looseObject({ id: z.string() });

const NewsSchema = z.discriminatedUnion('method', [
  news('turn/started', { turn: z.object({ id: z.string() }) }),
  z.object({ method: z.literal('turn/completed'), params: z.object({ threadId: z.string().nullish().catch(null), turn: OverSchema }).catch({ threadId: null, turn: unread }) }),
  news('item/started', { item }),
  news('item/completed', { item }),
  news('item/agentMessage/delta', delta),
  news('item/reasoning/summaryTextDelta', delta),
  news('item/reasoning/textDelta', delta),
  news('item/reasoning/summaryPartAdded', { itemId, summaryIndex: z.number() }),
  news('item/commandExecution/outputDelta', delta),
  news('item/mcpToolCall/progress', { itemId, message: z.string() }),
  news('item/fileChange/patchUpdated', { itemId, changes: z.unknown().optional() }),
  news('item/autoApprovalReview/completed', {
    reviewId: z.string(), targetItemId: z.string().nullish(), action: z.looseObject({ type: z.string() }),
    review: z.object({ status: z.string(), riskLevel: z.string().nullish(), rationale: z.string().nullish() }),
  }),
  news('turn/plan/updated', { plan: z.array(z.object({ step: z.string(), status: z.string() })) }),
  news('thread/started', { thread: z.object({ id: z.string(), agentNickname: z.string().nullish() }) }),
  news('thread/tokenUsage/updated', {
    tokenUsage: z.object({
      total: z.object({ totalTokens: z.number() }),
      last: z.object({ totalTokens: z.number(), inputTokens: count, cachedInputTokens: count, cacheWriteInputTokens: count, outputTokens: count }),
      modelContextWindow: z.number().nullish(),
    }),
  }),
  news('thread/goal/updated', { goal: z.object({ objective: z.string(), status: z.string(), tokenBudget: z.number().nullish(), tokensUsed: z.number() }) }),
  news('thread/goal/cleared', {}),
  news('account/rateLimits/updated', { rateLimits: z.object({ limitId: z.string().nullish(), primary: WindowSchema, secondary: WindowSchema, individualLimit: SpendSchema, spendControlReached: z.boolean().nullish() }) }),
  news('model/rerouted', { toModel: z.string() }),
  news('error', { error: ErrorSchema, willRetry: z.boolean() }),
  news('warning', { message: z.string() }),
  news('configWarning', { summary: z.string(), details: z.string().nullish() }),
  news('mcpServer/startupStatus/updated', { name: z.string(), status: z.string(), error: z.string().nullish() }),
]);
type KnownNews = z.infer<typeof NewsSchema>;
type NewsOf<M extends KnownNews['method']> = Extract<KnownNews, { method: M }>['params'];

/** Codex's own sentence, and a word for the kind of trouble. */
export function errorOf(error: z.infer<typeof ErrorSchema> | null | undefined): { code: string; text: string } {
  if (!error) return { code: 'other', text: 'Codex did not say why' };
  const info = error.codexErrorInfo;
  const kind = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] ?? 'other' : 'other';
  // The one kind of trouble that goes away by itself, and that the rest of the app knows by this name.
  const code = kind === 'usageLimitExceeded' ? 'limit' : kind;
  let text = error.message;
  try {
    // A provider's answer is passed on as it came.
    text = JSON.parse(text).error.message ?? text;
  } catch { /* It is a sentence already. */ }
  if (error.misalignment?.detailedExplanation) text += `\n${error.misalignment.detailedExplanation}`;
  if (code === 'unauthorized' && !isKeyOver(text)) text += `\n${signIn}`;
  return { code, text: text || 'Codex did not say why' };
}
/** Messages of the app go to Codex under this name; they stand in the chat already. */
export const ourName = 'cindertrack';
export const signIn = 'Sign in with: codex login';

const outputWhileRunning = 4_096;
/** The end of a growing output. */
function grow(output: Output | undefined, more: string): Output {
  const all = (output?.text ?? '') + more;
  let from = Math.max(0, all.length - outputWhileRunning);
  if (from > 0 && (all.charCodeAt(from) & 0xfc00) === 0xdc00) from++;
  const missing = (output?.cut ?? 0) + from;
  return { text: all.slice(from), ...(missing > 0 && { cut: missing }) };
}

export const windowName = (minutes: number) => (minutes % 1_440 === 0 ? `${minutes / 1_440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`);
const stepStates: Record<string, 'open' | 'doing' | 'done'> = { pending: 'open', inProgress: 'doing', completed: 'done' };

/** One step: works on a copy of the state and gathers what is to be told. */
class Reading {
  state: State;
  events: AgentEvent[] = [];
  help: Help;

  constructor(state: State, help: Help) {
    this.help = help;
    this.state = {
      ...state, turn: state.turn && { ...state.turn }, sent: { ...state.sent }, acts: { ...state.acts }, closed: { ...state.closed },
      helpers: { ...state.helpers }, names: { ...state.names }, early: { ...state.early }, answers: { ...state.answers },
      totals: { ...state.totals }, verdicts: { ...state.verdicts }, limits: { ...state.limits }, warned: { ...state.warned },
    };
  }

  tell(...events: AgentEvent[]) {
    this.events.push(...events);
  }

  tellAct(id: string, state: 'running' | 'ok' | 'failed' | 'refused') {
    const { act, output, parent } = this.state.acts[id]!;
    this.tell({ type: 'act', itemId: id, act, state, ...(output && { output }), ...(parent && { parent }) });
  }
  beginAct(id: string, thread: string, act: Act, more: { output?: Output; processId?: string; parent?: string } = {}) {
    this.state.acts[id] = { act, state: 'running', thread, answers: this.state.answers[thread] ?? 0, since: this.help.now, background: false, ...more };
    this.tellAct(id, 'running');
  }
  /** `late`: Codex may still tell its end. */
  endAct(id: string, state: 'ok' | 'failed' | 'refused', late = false) {
    const wasBackground = this.state.acts[id]!.background;
    this.tellAct(id, state);
    delete this.state.acts[id];
    if (late) this.state.closed[id] = true;
    if (wasBackground) this.tellBackground();
  }
  tellBackground() {
    const items = Object.entries(this.state.acts).filter(([, { background }]) => background).map(([id, { act, since, parent }]): BackgroundItem => ({
      id, kind: act.kind === 'helper' ? 'helper' : 'command', title: act.kind === 'helper' ? act.title : act.kind === 'run' ? act.command : id, since, canStop: true, itemId: id, ...(parent && { within: parent }),
    }));
    this.tell({ type: 'background', items });
  }
  toBackground(ids: string[]) {
    for (const id of ids) this.state.acts[id] = { ...this.state.acts[id]!, background: true };
    if (ids.length) this.tellBackground();
  }
  say(id: string, level: 'info' | 'warning', text: string) {
    this.tell({ type: 'said', itemId: id, level, text });
  }

  hear(raw: News) {
    const known = NewsSchema.safeParse(raw);
    if (!known.success) return;
    const { method, params } = known.data;
    if (method === 'thread/started') {
      if (params.thread.agentNickname) this.state.names[params.thread.id] = params.thread.agentNickname;
      return;
    }
    const thread = params.threadId ?? this.state.thread;
    if (thread !== this.state.thread && !this.state.helpers[thread]) {
      this.state.early[thread] = [...(this.state.early[thread] ?? []), raw];
      return;
    }
    this.hearKnown(known.data, thread);
  }

  hearKnown({ method, params }: Exclude<KnownNews, { method: 'thread/started' }>, thread: string) {
    const parent = this.state.helpers[thread]?.itemId;
    const under = parent ? { parent } : {};
    const isOwn = thread === this.state.thread;
    switch (method) {
      case 'turn/started':
        return isOwn ? this.turnBegan(params.turn.id) : this.helperBegan(thread, params.turn.id);
      case 'turn/completed':
        return isOwn ? this.turnOver(params) : this.helperOver(thread, params);
      case 'item/started':
        return this.item(params.item, thread, false);
      case 'item/completed':
        return this.item(params.item, thread, true);
      case 'item/agentMessage/delta':
        return this.tell({ type: 'words', itemId: params.itemId, who: 'agent', add: params.delta, ...under });
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        return this.tell({ type: 'thought', itemId: params.itemId, add: params.delta, ...under });
      case 'item/reasoning/summaryPartAdded':
        if (params.summaryIndex > 0) this.tell({ type: 'thought', itemId: params.itemId, add: '\n\n', ...under });
        return;
      case 'item/commandExecution/outputDelta':
        return this.grew(params.itemId, (act) => ({ output: grow(act.output, params.delta) }));
      case 'item/mcpToolCall/progress':
        return this.grew(params.itemId, () => ({ output: cut(params.message) }));
      case 'item/fileChange/patchUpdated':
        return this.grew(params.itemId, () => ({ act: { kind: 'change', files: filesOf(params.changes) } }));
      case 'item/autoApprovalReview/completed':
        return this.judged(params);
      case 'turn/plan/updated': {
        const turnId = isOwn ? this.state.turn?.id : this.state.helpers[thread]!.turnId;
        if (!turnId) return;
        const act: Act = { kind: 'plan', steps: params.plan.map(({ step, status }) => ({ text: step, state: stepStates[status] ?? 'open' })) };
        const id = `plan-${turnId}`;
        return this.state.acts[id] ? this.grew(id, () => ({ act })) : this.beginAct(id, thread, act, under);
      }
      case 'thread/tokenUsage/updated':
        return this.used(params.tokenUsage, thread);
      case 'thread/goal/updated':
      case 'thread/goal/cleared':
        return isOwn ? this.goal('goal' in params ? params.goal : null) : undefined;
      case 'account/rateLimits/updated':
        return this.limits(params.rateLimits);
      case 'model/rerouted':
        this.say(newId(), 'info', `Another model answers: ${params.toModel}`);
        if (!isOwn) return;
        this.state.model = params.toModel;
        return this.tell({ type: 'identity', agentSession: thread, model: params.toModel });
      case 'error':
        if (params.willRetry && isOwn && this.state.turn) this.say(`retry-${this.state.turn.id}`, 'info', errorOf(params.error).text);
        return;
      case 'warning':
        return this.warn(params.message);
      case 'configWarning':
        return this.warn([params.summary, params.details].filter(Boolean).join('\n'));
      case 'mcpServer/startupStatus/updated':
        if (params.status === 'failed') this.warn(`The MCP server ${params.name} did not start: ${params.error ?? 'no reason given'}`);
    }
  }

  turnBegan(id: string) {
    const { awaits, turn, isShared, goalActive } = this.state;
    // The plan was answered over there.
    if (turn?.askId) this.tell({ type: 'ask-over', askId: turn.askId, answer: null }, { type: 'turn-over', turnId: turn.id, how: 'done' });
    this.state.awaits = null;
    this.state.turn = { id, planMode: awaits ? awaits.kind === 'message' && awaits.plan === true : isShared && this.help.plans === true, folds: awaits?.kind === 'fold', plan: null, askId: null };
    this.tell({ type: 'turn-began', turnId: id, ...(!awaits && !(isShared && !goalActive) && { woken: true }) });
    if (awaits?.kind === 'message' && awaits.silent) this.person(awaits.silent);
  }
  /** Written in Codex's own program. */
  typed(id: string, { text, pictures }: Extract<Meaning, { kind: 'person' }>) {
    // What Codex tells the model for a goal goes the same way.
    if (text.startsWith('<codex_internal_context')) return;
    const files = pictures.flatMap((one) => this.help.keepPicture(one) ?? []);
    if (text || files.length > 0) this.person({ id, text, files });
  }
  person({ id, text, files }: Outgoing) {
    this.tell({ type: 'words', itemId: id, who: 'person', full: text, ...(files.length > 0 && { files }) });
  }

  turnOver({ turn: { id, status, error } }: NewsOf<'turn/completed'>) {
    const { turn } = this.state;
    if (!turn || turn.askId || (id !== null && id !== turn.id)) return;
    // Threads that did not turn out to be helpers, such as the judge's.
    this.state.early = {};
    const how = status === 'completed' ? 'done' : status === 'interrupted' ? 'stopped' : 'failed';
    this.settle(this.state.thread, how === 'stopped');
    this.toBackground(Object.entries(this.state.acts).filter(([, { act, background }]) => act.kind === 'helper' && !background).map(([actId]) => actId));
    if (how === 'done' && turn.plan) {
      // With Codex's own id the chat can be cut behind the plan.
      const askId = turn.plan.id;
      this.state.turn = { ...turn, askId };
      return this.tell({ type: 'ask', askId, ask: { kind: 'plan', text: turn.plan.text } });
    }
    this.state.turn = null;
    this.tell({ type: 'turn-over', turnId: turn.id, how, ...(how === 'failed' && { error: errorOf(error) }) });
  }

  /** The end of a thread's turn: what still runs is in the background, or over without anybody saying how. */
  settle(thread: string, stopped: boolean) {
    const stay: string[] = [];
    for (const [id, { act, thread: whose, background }] of Object.entries(this.state.acts)) {
      if (whose !== thread || act.kind === 'helper') continue;
      if (act.kind === 'run' && this.help.alive.has(id) && (background || !stopped)) {
        if (!background) stay.push(id);
      } else this.endAct(id, act.kind === 'plan' ? 'ok' : 'failed', true);
    }
    this.toBackground(stay);
  }

  item(value: z.infer<typeof item>, thread: string, isOver: boolean) {
    const { id } = value;
    if (this.state.closed[id]) return;
    const isOwn = thread === this.state.thread;
    const parent = this.state.helpers[thread]?.itemId;
    const under = parent ? { parent } : {};
    const meaning = meaningOf(value, this.help.keepPicture);
    if (!isOver && (meaning.kind === 'words' || meaning.kind === 'thought')) this.thinksOn(thread);

    switch (meaning.kind) {
      case 'words': {
        if (!isOver) return;
        const turn = isOwn ? this.state.turn : null;
        const [, words, plan] = (turn?.planMode && /^([\s\S]*?)\s*<proposed_plan>\s*([\s\S]*?)\s*(?:<\/proposed_plan>[\s\S]*)?$/.exec(meaning.text)) || [];
        if (turn && plan !== undefined) turn.plan ??= { id: newId(), text: plan };
        const full = words ?? meaning.text;
        if (full) this.tell({ type: 'words', itemId: id, who: 'agent', full, ...under });
        return;
      }
      case 'thought':
        if (isOver && meaning.text) this.tell({ type: 'thought', itemId: id, full: meaning.text, ...under });
        return;
      case 'person': {
        // A helper's first message is its task, which stands in its row.
        const message = meaning.clientId === null ? undefined : this.state.sent[meaning.clientId];
        if (isOwn && !message && isOver && this.state.isShared && !this.state.unsaid[meaning.clientId ?? ''] && !this.state.closed[id]) this.typed(id, meaning);
        if (!isOwn || !message) return;
        // Its end comes too, and is then nobody's.
        this.state.closed[id] = true;
        delete this.state.sent[message.id];
        return this.person(message);
      }
      case 'plan':
        if (!isOver) return;
        if (isOwn && this.state.turn?.planMode) this.state.turn.plan = { id, text: meaning.text.trim() };
        else if (meaning.text) this.tell({ type: 'words', itemId: id, who: 'agent', full: meaning.text, ...under });
        return;
      case 'folded':
        if (isOwn) this.tell(isOver ? { type: 'folded', itemId: id, reason: this.state.turn?.folds ? 'person' : 'full' } : { type: 'folding', on: true });
        return;
      case 'said':
        if (isOver && meaning.text) this.say(id, 'info', meaning.text);
        return;
      case 'helper':
        return this.helper(id, thread, meaning, isOver);
      case 'act': {
        if (value.type === 'functionCallOutput' && value.name === ourName) return;
        const state = isOver && (meaning.state ?? 'running') === 'running' ? 'ok' : meaning.state ?? 'running';
        const { act, output, processId } = meaning;
        if (state === 'running') return this.beginAct(id, thread, act, { ...under, ...(output && { output }), ...(processId && { processId }) });
        const before = this.state.acts[id];
        if (!before) return this.tell({ type: 'act', itemId: id, act, state, ...(output && { output }), ...under });
        // Without a last word the output is what had come so far.
        this.state.acts[id] = { ...before, act, output: output && (output.text !== undefined || !before.output) ? output : before.output && { ...before.output, ...output } };
        return this.endAct(id, state);
      }
    }
  }

  /** The model has gone on to its next answer: a command of an earlier one has been left running. */
  thinksOn(thread: string) {
    const answers = this.state.answers[thread] ?? 0;
    this.toBackground(Object.entries(this.state.acts)
      .filter(([, { act, thread: whose, answers: then, background }]) => act.kind === 'run' && whose === thread && then < answers && !background)
      .map(([id]) => id));
  }

  grew(id: string, change: (act: OpenAct) => Partial<OpenAct>) {
    const act = this.state.acts[id];
    if (!act) return;
    this.state.acts[id] = { ...act, ...change(act) };
    this.tellAct(id, 'running');
  }

  helper(id: string, thread: string, meaning: Extract<Meaning, { kind: 'helper' }>, isOver: boolean) {
    if (meaning.how === 'ended') {
      for (const child of meaning.threads) {
        const helper = this.state.helpers[child];
        if (helper && !helper.turnId && this.state.acts[helper.itemId]) this.endAct(helper.itemId, meaning.failed ? 'failed' : 'ok');
      }
      return;
    }
    const name = meaning.threads.map((child) => this.state.names[child]).find(Boolean);
    const act: Helper['act'] = {
      kind: 'helper', title: meaning.wish?.trim().split('\n')[0]?.slice(0, 120) || name || meaning.title || 'helper',
      ...(name && { agent: name }), ...(meaning.model && { model: meaning.model }), ...(meaning.wish && { wish: meaning.wish }),
    };
    const parent = this.state.helpers[thread]?.itemId;
    const isKnown = meaning.threads.some((child) => this.state.helpers[child]?.itemId === id);
    if (isKnown) return;
    if (!this.state.acts[id]) this.beginAct(id, thread, act, parent ? { parent } : {});
    else if (isOver) this.grew(id, () => ({ act }));
    if (isOver && meaning.failed) return this.endAct(id, 'failed');
    for (const child of meaning.threads) {
      this.state.helpers[child] = { itemId: id, act, turnId: null, ...(parent && { parent }) };
      const early = this.state.early[child] ?? [];
      delete this.state.early[child];
      for (const one of early) this.hear(one);
    }
  }
  helperBegan(thread: string, turnId: string) {
    const helper = this.state.helpers[thread]!;
    // It had ended and gets more work: a row that is over does not begin again.
    const itemId = this.state.acts[helper.itemId] ? helper.itemId : turnId;
    this.state.helpers[thread] = { ...helper, itemId, turnId };
    if (itemId === turnId) this.beginAct(itemId, this.state.thread, helper.act, helper.parent ? { parent: helper.parent } : {});
  }
  helperOver(thread: string, { turn }: NewsOf<'turn/completed'>) {
    const helper = this.state.helpers[thread]!;
    if (helper.turnId === null || (turn.id !== null && turn.id !== helper.turnId)) return;
    this.settle(thread, turn.status === 'interrupted');
    this.state.helpers[thread] = { ...helper, turnId: null };
    if (!this.state.acts[helper.itemId]) return;
    if (turn.status !== 'completed' && turn.status !== 'interrupted') this.grew(helper.itemId, () => ({ output: { text: errorOf(turn.error).text } }));
    this.endAct(helper.itemId, turn.status === 'completed' ? 'ok' : 'failed');
  }

  judged({ reviewId, targetItemId, review, action }: NewsOf<'item/autoApprovalReview/completed'>) {
    const what = ['command', 'program', 'stdin', 'target', 'toolName', 'reason'].map((name) => action[name]).find((value) => typeof value === 'string')
      ?? (Array.isArray(action.files) ? action.files.join(', ') : action.type);
    const text = `Codex's judge: ${review.status}${review.riskLevel ? `, risk ${review.riskLevel}` : ''}.${review.rationale ? ` ${review.rationale}` : ''} (${what})`;
    if (targetItemId) this.state.verdicts[targetItemId] = text;
    this.say(reviewId, review.status === 'approved' ? 'info' : 'warning', text);
  }

  used({ total, last, modelContextWindow }: NewsOf<'thread/tokenUsage/updated'>['tokenUsage'], thread: string) {
    const isOwn = thread === this.state.thread;
    const works = isOwn ? this.state.turn : this.state.helpers[thread]!.turnId;
    const isNew = this.state.totals[thread] !== total.totalTokens;
    this.state.totals[thread] = total.totalTokens;
    if (!isNew) return;
    this.state.answers[thread] = (this.state.answers[thread] ?? 0) + 1;
    // Outside of a turn it is the sum of a chat gone on with: only how full the context is counts.
    const tokens = works
      ? { input: Math.max(0, last.inputTokens - last.cachedInputTokens - last.cacheWriteInputTokens), cacheRead: last.cachedInputTokens, cacheWritten: last.cacheWriteInputTokens, output: last.outputTokens }
      : { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
    const model = isOwn ? this.state.model : this.state.helpers[thread]!.act.model;
    this.tell({ type: 'used', ...(model && { model }), ...(!isOwn && { aside: true as const }), ...tokens, ...(isOwn && modelContextWindow && { context: { used: last.totalTokens, size: modelContextWindow } }) });
  }

  goal(goal: { objective: string; status: string; tokenBudget?: number | null; tokensUsed: number } | null) {
    const event: AgentEvent = goal
      ? { type: 'native-goal', text: goal.objective, state: goal.status, stands: goalStands.get(goal.status) ?? 'unknown', used: goal.tokensUsed, cap: goal.tokenBudget ?? null }
      : { type: 'native-goal', text: null };
    const written = goal && JSON.stringify(event);
    if (written === this.state.goal) return;
    this.state.goal = written;
    this.state.goalActive = goal?.status === 'active';
    this.state.goalUsed = goal?.tokensUsed ?? 0;
    this.state.goalCap = goal?.tokenBudget ?? null;
    this.tell(event);
  }

  limits(said: NewsOf<'account/rateLimits/updated'>['rateLimits']) {
    const before = JSON.stringify(this.state.limits);
    for (const { id, share, resetsAt, blocked } of metersIn(said)) {
      const old = this.state.limits[id];
      const until = resetsAt == null ? old?.resetsAt ?? null : resetsAt * 1_000;
      // Nothing said of it is no end of it, but a new month is.
      this.state.limits[id] = { id, share, resetsAt: until, blocked: blocked ?? (old?.resetsAt === until && old.blocked) };
    }
    if (JSON.stringify(this.state.limits) !== before) this.tell({ type: 'limits', limits: Object.values(this.state.limits) });
  }

  warn(text: string) {
    if (this.state.warned[text]) return;
    this.state.warned[text] = true;
    this.say(newId(), 'warning', text);
  }
}

export function read(state: State, one: News, help: Help): Step {
  const reading = new Reading(state, help);
  reading.hear(one);
  return reading;
}

const nothing: Help = { now: 0, alive: new Set(), keepPicture: () => null };

/** The answer to a plan, or null when it is stopped: only now is its turn over. */
export function planOver(state: State, answer: Answer | null, how: 'done' | 'stopped'): Step {
  const reading = new Reading(state, nothing);
  const { turn } = state;
  if (turn?.askId) {
    reading.state.turn = null;
    reading.tell({ type: 'ask-over', askId: turn.askId, answer }, { type: 'turn-over', turnId: turn.id, how });
  }
  return reading;
}

/** An act Codex knows nothing of any more. */
export function forget(state: State, id: string): Step {
  const reading = new Reading(state, nothing);
  if (reading.state.acts[id]) reading.endAct(id, 'failed', true);
  return reading;
}

/** Codex is no more: ends all that is open. */
export function gone(state: State, how: 'stopped' | 'failed', error?: { code: string; text: string }): Step {
  const reading = new Reading(state, nothing);
  const { acts, turn } = reading.state;
  if (Object.values(acts).some(({ background }) => background)) reading.tell({ type: 'background', items: [] });
  for (const id of Object.keys(acts)) {
    acts[id] = { ...acts[id]!, background: false };
    reading.endAct(id, acts[id]!.act.kind === 'plan' ? 'ok' : 'failed', true);
  }
  if (turn?.askId) reading.tell({ type: 'ask-over', askId: turn.askId, answer: null });
  if (turn) reading.tell({ type: 'turn-over', turnId: turn.id, how, ...(error && how === 'failed' && { error }) });
  reading.state.turn = null;
  return reading;
}
