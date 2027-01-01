import { z } from 'zod';

import { mostProofPictures, type ProofKind, type ProofPicture, type Proof, type Way } from '../../protocol/goals.ts';
import { isUnclear, plainly } from '../../protocol/measured.ts';
import { slugIn } from '../../protocol/preset-names.ts';
import { calledIn } from '../chats/named-presets.ts';
import type { Pictures } from '../chats/pictures.ts';
import { BeforeSchema, type Before } from '../goals/before.ts';
import { inTurn } from '../goals/check-run.ts';
import type { End, Goals, Opening } from '../goals/goals.ts';
import { usesOf } from '../goals/on-way.ts';
import { ClaimSchema } from '../goals/proofs.ts';
import { Refused } from '../goals/states.ts';
import type { Settings } from '../settings.ts';
import type { Chat } from '../store/chats.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { Surfaces } from '../surfaces/surfaces.ts';

/** What a tool says back: what is the case and what to do next. `ok` is whether it is as the agent wanted it, or waits for the person: that is no failure. */
export interface Answer {
  ok: boolean;
  text: string;
  /** Shown to the agent beside the text, where its way to the tools can carry one. */
  picture?: { mime: string; data: Buffer };
}

const line = z.string().trim().min(1).max(200);
const file = z.string().min(1).max(4096);
const long = z.string().trim().min(1).max(20_000);


export const HelperStartSchema = z.object({
  task: long,
  provider: line.optional(),
  model: line.optional(),
  effort: line.optional(),
  name: line.transform(slugIn).optional(),
  role: z.enum(['reader', 'breaker']).optional().describe('Its "read" or "tried" then counts for your goal'),
  ownFolder: z.boolean().optional().describe('A new worktree, without what you have not committed'),
  to: line.optional().describe('Id of a helper you have: goes on with this (another model too), or this answers it'),
});
export const HelperWaitSchema = z.object({
  helpers: z.array(line).optional().describe('Ids; left out: all of yours'),
  all: z.boolean().optional().describe('Wait for all, not for the first'),
});

export const HelperLookSchema = z.object({
  helper: line.optional().describe('Left out: all'),
  stop: z.boolean().optional(),
  agents: line.optional().describe('Lists models of this provider, or "all"'),
});

/** Gives work to other chats. Whether it may be done, and by whom, is decided behind this. */
export interface Helpers {
  start(chatId: string, input: z.infer<typeof HelperStartSchema>): Promise<Answer>;
  /** The names of those that have not ended. */
  atWork(chatId: string): string[];
  /** How they stand now, without waiting; or ends one. */
  look(chatId: string, input: z.infer<typeof HelperLookSchema>): Promise<Answer>;
  /** `gone`: nobody hears the answer any more. */
  wait(chatId: string, input: z.infer<typeof HelperWaitSchema>, gone: AbortSignal): Promise<Answer>;
}

/** `count`: so many agents, and as many helpers. */
export interface NamedPreset { name: string; note: string; count: number }
/** As an agent reads them. */
export const listOfPresets = (presets: NamedPreset[]): string =>
  `${presets.map(({ name, note, count }) => [name, count > 1 && `×${count}`, note && `(${note.slice(0, 60)})`].filter(Boolean).join(' ')).join(', ')}${presets.some(({ count }) => count > 1) ? '. ×n: n helpers get the task' : ''}`;

export interface Ports {
  store: Store;
  settings: Settings;
  goals: Goals;
  helpers: Helpers;
  surfaces: Pick<Surfaces, 'put' | 'change' | 'wait'>;
  pictures: Pick<Pictures, 'keep' | 'withShown'>;
  /** Names under which the person has an agent and a model ready for helpers. */
  presets?(chat: Chat): NamedPreset[];
  /** Tools of other parts that this chat has besides, such as those of the browser. Also a helper gets them. */
  moreTools?(chat: Chat): Tool[];
}

interface Call<Input> extends Ports {
  chat: Chat;
  input: Input;
  gone: AbortSignal;
  /** An earlier core was asked this already. */
  isAgain: boolean;
  /** After what else the agent sent for this chat: what is `beside` waits for nobody by itself. */
  inLine<T>(work: () => Promise<T>): Promise<T>;
}

export interface Tool {
  name: string;
  /** What the agent reads of it; left out where the name says enough. */
  says?: string;
  shape: z.ZodObject;
  /** It may take hours, and holds up no other call of its chat. */
  beside?: true;
  /** What an earlier core was asked, and did not answer, can be taken up in this chat: it waits for somebody, and is not done twice. */
  canTakeUp?(ports: Ports, chatId: string): boolean;
  // Any, because each row of the table has its own shape; `deskOf` has checked it.
  run(call: Call<any>): Promise<Answer>;
}

export const tool = <Shape extends z.ZodObject>(one: Omit<Tool, 'shape' | 'run'> & { shape: Shape; run(call: Call<z.infer<Shape>>): Promise<Answer> }): Tool => one;

const yes = (text: string): Answer => ({ ok: true, text });
const no = (text: string): Answer => ({ ok: false, text });

export const whenToOpen =
  'Open a goal when the person asks for a result that will take more than a few minutes or that can be checked; not for a question or a talk. Ask in "before" what you can foresee: questions that come later find nobody.';

/** An effort counts from a turn on. */
const climbs = 'You get more room to think from your next turn on. So change nothing more now and end this one: you are set going again at once.';

const proveShape = z.object({
  kind: z.enum(['tests', 'measure', 'read', 'tried', 'missing']),
  command: z.string().max(4000).optional().describe('For tests, measure'),
  target: line.optional().describe('For measure: "< 17" for the last number printed'),
  text: z.string().max(20_000).optional().describe('For read, tried, missing'),
  found: z.number().optional().describe('For read, tried: faults'),
  fixed: z.number().optional().describe('Of these, mended'),
});
async function prove({ goals, store, chat, input }: Call<z.infer<typeof proveShape>>, pictures: ProofPicture[] = []): Promise<Answer> {
  const claim = ClaimSchema.safeParse(input);
  if (!claim.success) return no(faults(claim.error, input));
  const goal = goalOf(store, chat);
  if (!goal) return noGoal(store, chat);
  const proof = await goals.prove(goal.id, claim.data, chat.id, pictures);
  const { says, isDone } = await goals.wanted(goal.id);
  const isMaker = goal.leadChatId === chat.id;
  const next = !isMaker ? 'Put what you found into your last message.' : isDone ? 'Nothing more is wanted: call goal_ready.' : says;
  const { ok, text } = seen(proof);
  if (isMaker && !proof.ok && goals.wasTooOften(goal.id)) return no(`${text} This has failed as often as the person allows, so they were asked how to go on. End your turn: the answer comes as a message.`);
  const until = proof.ok || !proof.left ? '' : ` If this fails ${proof.left === 1 ? 'once more' : `${proof.left} more times`}, the person is asked how to go on.${isMaker ? ' If it cannot pass, do not look for a way around it: tell them why with goal_ask.' : ` ${next} Say this there, too.`}`;
  const kept = proof.pictures ? ` Kept: ${proof.pictures.map(({ path }) => path).join(', ')}.` : '';
  return { ok, text: `${ok ? `${text} ${next}` : `${text}${isMaker && goals.climbsNow(goal.id) ? ` ${climbs}` : ''}${until}`}${kept}` };
}

const goalTools: Tool[] = [
  tool({
    name: 'goal_open',
    says: whenToOpen,
    shape: z.object({
      title: line.describe('A few words, in their language'),
      wish: long.describe('In their own words'),
      target: line.optional().describe('If it can be measured: "opens in under 1 s"'),
      // Its parts by words only: as a schema they would take twice as much of every chat's first request.
      before: z.unknown().optional().describe('{commands: [that will need a yes], questions: [{question, options, recommend: index}]}'),
    }),
    // It waits for the person, who may take minutes.
    beside: true,
    canTakeUp: ({ goals }, chatId) => goals.beginning.pendingIn(chatId, true) !== null,
    async run({ goals, settings, store, chat, input: { before, ...wish }, gone, isAgain, inLine }) {
      const given = BeforeSchema.safeParse(asJson(before) ?? {});
      if (!given.success) return no(faults(given.error, before));
      const opened = await inLine(() => openOnce(wish, given.data));
      if (typeof opened !== 'string') return opened;
      const isAsked = goals.beginning.pendingIn(chat.id, isAgain) === opened;
      const said = isAsked ? await goals.beginning.heard(opened, gone) : '';
      if (said === null) return no('Nobody waits for this any more. What the person says comes as a message.');
      if (goals.get(opened).endedAt !== null) return no(said);
      const { says } = await goals.wanted(opened);
      const uses = usesOf(settings.ofChat(chat.id, chat.projectId));
      return yes(`The goal "${goals.get(opened).title}" is open. ${said && `${said} `}${uses && `${uses} `}Do the work, then show it. ${says}`);

      async function openOnce(wish: Omit<Opening, 'chatId'>, before: Before): Promise<string | Answer> {
        // The call before this one was cut off, and its card still stands.
        const pending = goals.beginning.pendingIn(chat.id, isAgain);
        if (pending !== null) return pending;
        const current = goalOf(store, chat);
        if (current?.state === 'working' || current?.state === 'needs-you') return no(`This chat already works on the goal "${current.title}". Finish that one first.`);
        const { id } = await goals.open({ chatId: chat.id, ...wish });
        goals.beginning.put(id, chat.id, before);
        return id;
      }
    },
  }),
  tool({
    name: 'goal_prove',
    says:
      'Show that the goal is reached. For "tests" and "measure" CinderTrack runs your command itself, in the goal\'s folder. ' +
      '"read" and "tried" count only from a chat that did not make the change. "missing" says what was not checked, or that there are no tests.',
    // One plain object, because providers refuse a choice at the top. `ClaimSchema` then says what belongs to which kind.
    shape: proveShape,
    run: (call) => prove(call),
  }),
  tool({
    name: 'goal_ask',
    says: 'Ask the person what only they can decide. If it is about something to be seen, pass pictures: they are shown before the choices.',
    shape: z.object({
      question: long,
      options: z.array(z.union([line, z.object({ label: line, picture: file.optional() })])).optional(),
      pictures: z.array(z.object({ path: file, caption: line.optional() })).optional(),
      recommend: z.number().optional().describe('Index'),
      easyToChange: z.boolean().optional().describe('Later changes cost little'),
    }),
    async run({ goals, store, pictures: copies, chat, input: { question, options = [], pictures = [], recommend, easyToChange } }) {
      const goal = goalOf(store, chat);
      if (!goal) return noGoal(store, chat);
      if (goal.state !== 'working') return waits(goal);
      const choices = options.map((one) => (typeof one === 'string' ? { label: one, picture: undefined } : one));
      // A question of a goal has choices of words only: the picture of one goes by its name.
      const captions = new Map(pictures.map(({ path, caption }) => [path, caption]));
      for (const { label, picture } of choices) if (picture) captions.set(picture, label);
      const kept = [...captions].map(([path, caption]) => ({ path, caption, copy: copies.keep(chat.id, path) }));
      const lost = kept.filter(({ copy }) => !copy).map(({ path }) => path);
      if (recommend !== undefined && !choices[recommend]) return no('Nothing was asked: recommend has to be the index of one of the options.');
      if (lost.length > 0) return no(`The person was not asked, because these pictures cannot be shown: ${lost.join(', ')}. Pass picture files that exist.`);
      const shown = copies.withShown(chat.id, kept.map(({ copy, caption }) => ({ ...copy!, ...(caption && { caption }) })));
      const goesOnAt = goals.ask(goal.id, { text: question, options: choices.map(({ label }) => label), ...(shown.length > 0 && { pictures: shown }), ...(recommend !== undefined && { recommends: choices[recommend]!.label }), isEasy: easyToChange }, chat.id);
      return yes(`The person was asked. End your turn: ${goesOnAt === null ? 'the answer' : 'their answer, or word to go on with your own,'} comes as a message.`);
    },
  }),
  tool({
    name: 'goal_ready',
    says: 'Say that the goal is reached. Refused with what is still wanted. The person looks at it, and CinderTrack lands it: do not merge or push yourself.',
    shape: z.object({}),
    async run({ goals, store, helpers, chat }) {
      const goal = goalOf(store, chat);
      if (!goal) return noGoal(store, chat);
      if (goal.state === 'ready' && goal.leadChatId === chat.id) {
        const answer = await goals.end(goal.id, chat.id);
        return answer.ok || answer.why !== 'missing' ? ended(goal, answer) : changedSinceShown((await goals.wanted(goal.id)).says);
      }
      if (goal.state !== 'working') return waits(goal);
      const atWork = helpers.atWork(chat.id);
      if (atWork.length > 0) return no(`Not ready: your helpers still work: ${atWork.join(', ')}. Wait for them with helper_wait, or end your turn: their ends come as messages.`);
      // Before `ready`, which counts each try. What was shown anew is called ready anew.
      if (goal.leadChatId === chat.id && goals.wasReady(goal.id)) {
        const { missing, says } = await goals.wanted(goal.id);
        const end = missing.length > 0 ? await goals.end(goal.id, chat.id) : null;
        if (end?.ok) return ended(goal, end);
        if (end?.why === 'missing') return changedSinceShown(says);
        if (end?.why === 'blind') return ended(goal, end);
      }
      const answer = await goals.ready(goal.id, chat.id);
      if (answer.ok) return yes('The goal is ready, and the person looks at it now. End your turn with a short summary. Once they have said in this chat that they are content, and all of it is merged, call goal_ready again: that ends the goal.');
      if (answer.asks) return yes('What comes before it is shown, so the person is asked now whether the goal goes on. End your turn: the answer comes as a message.');
      if (store.goals.get(goal.id)!.state === 'needs-you')
        return no(`Not ready: still wanted: ${answer.missing.join(', ') || 'a part of the code by one of your workers'}. After so many tries the person was asked how to go on. End your turn: the answer comes as a message.`);
      if (goals.climbsNow(goal.id)) return no(`Not ready: still wanted: ${answer.missing.join(', ') || 'a part of the code by one of your workers'}. ${climbs}`);
      return no(`Not ready: ${(await goals.wanted(goal.id)).says.replace(/^S/, 's')}`);
    },
  }),
];

const own = goalTools.find(({ name }) => name === 'goal_prove')!;
/** The same for a helper, who alone can show what it saw: in the first request of every maker the pictures would only cost. */
const proveByHelper = tool({
  ...own,
  shape: proveShape.extend({ pictures: z.array(z.object({ path: file, caption: line.optional() })).max(mostProofPictures).optional().describe('For tried, only if you were told to take some') }),
  run(call) {
    const { pictures: copies, store, chat, input: { pictures = [], ...claim } } = call;
    // At a second look the same are passed again: no second copy, and what each shows need not be said anew.
    const known = new Map(store.proofs.ofGoal(goalOf(store, chat)?.id ?? '').filter(({ chatId }) => chatId === chat.id).flatMap((proof) => proof.pictures ?? []).map((one) => [one.path, one]));
    const kept = pictures.map(({ path, caption }) => ({ path, caption, copy: known.get(path) ?? copies.keep(chat.id, path) }));
    // A drawing of lines is made, not seen.
    const lost = kept.filter(({ copy }) => !copy || copy.mime === 'image/svg+xml').map(({ path }) => path);
    if (lost.length > 0) return Promise.resolve(no(`Nothing was shown, because these are no pictures that can be shown: ${lost.join(', ')}. Pass files that exist, as PNG, JPEG, WebP or GIF.`));
    const its = new Map(kept.map(({ copy, caption }) => [copy!.path, { ...copy!, ...(caption && { caption }) }]));
    return prove({ ...call, input: claim }, [...its.values()]);
  },
});

const helperStart = tool({
  name: 'helper_start',
  says:
    'Hand a self-contained task to a helper, an agent in a new chat that knows nothing of this one and costs a context of its own. Go on with your work: ' +
    'its end comes as a message, so never ask for it.',
  shape: HelperStartSchema,
  beside: true,
  run: ({ helpers, chat, input }) => helpers.start(chat.id, input),
});
/** Where helpers are off: the person is asked first, unless they named the preset themselves. Without it an agent that was told to get some starts them from its shell, where nobody sees them. */
const helperAsk: Tool = tool({
  name: 'helper_start',
  says: 'Only when the person wants other agents or subagents: hands one a self-contained task. Off here, so the person is asked first. Never start agents from your shell.',
  shape: HelperStartSchema.pick({ task: true, provider: true, model: true, effort: true, name: true }).extend({ ownFolder: z.boolean().optional() }),
  beside: true,
  run: ({ helpers, chat, input }) => helpers.start(chat.id, input),
});
/** The same with the names in it that bring an agent and a model of their own. */
const withPresets = (presets: NamedPreset[]): Tool => ({
  ...helperStart,
  shape: HelperStartSchema.extend({ name: HelperStartSchema.shape.name.describe(`One of these brings its own agent and model: ${listOfPresets(presets)}`) }),
});
const helperTools: Tool[] = [
  helperStart,
  tool({
    name: 'helper_wait',
    says: 'Wait until a helper ends or asks something, when nothing else is left to do. If this call is cut off, they go on all the same.',
    shape: HelperWaitSchema,
    beside: true,
    run: ({ helpers, chat, input, gone }) => helpers.wait(chat.id, input, gone),
  }),
  tool({
    name: 'helper_look',
    says: 'What a helper does now, or stop it.',
    shape: HelperLookSchema,
    beside: true,
    run: ({ helpers, chat, input }) => helpers.look(chat.id, input),
  }),
];

/**
 * They stand in every chat's first request, so little but what they are for and the names of their fields does; the skill `draw` tells the rest,
 * and `core/surfaces` checks what comes. The order is there because a screen is seen while it is written: agents write fields as they are listed. Beside, because a drawing must not wait for tests that run.
 */
const some = z.unknown().optional();
const surfaceTools: Tool[] = [
  tool({
    name: 'surface_put',
    says: 'Your own screen for a chart, table, form, live board, design or idea to see and press; read skill draw. page: {height, waiting, style, body, script}, in this order',
    shape: z.object({ surface: some, title: some, data: some, drawing: some, page: some, file: some, sources: some, actions: some, base: some, save: some, close: some }),
    beside: true,
    run: ({ surfaces, store, chat, input }) => surfaces.put(chat.id, goalOf(store, chat)?.id ?? null, input),
  }),
  tool({ name: 'surface_data', shape: z.object({ surface: some, set: some }), beside: true, run: ({ surfaces, chat, input }) => surfaces.change(chat.id, input) }),
  tool({ name: 'surface_wait', shape: z.object({ surface: some, for: some }), beside: true, run: ({ surfaces, chat, input, gone }) => surfaces.wait(chat.id, input, gone) }),
];

/** The tools of a chat, by the settings it began with. A helper only shows what it found: goals, questions and helpers are its parent's. */
export function toolsFor({ delegation, goals, surfaces = false }: Pick<Way, 'delegation' | 'goals'> & Partial<Pick<Way, 'surfaces'>>, { isHelper = false, isCalled = false } = {}): Tool[] {
  const ofHelpers = delegation.how === 'off' ? (goals || isCalled ? [helperAsk] : []) : helperTools;
  const its = isHelper ? (goals ? [proveByHelper] : []) : [...(goals ? goalTools : []), ...ofHelpers];
  return surfaces ? [...its, ...surfaceTools] : its;
}

export type Listed = ReturnType<typeof listed>;

/** A tool as an agent sees it. */
export function listed({ name, says, shape }: Tool) {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(shape, {
    io: 'input',
    // Who breaks a limit is told so. In every chat's first request they would be a tenth of the whole list.
    override({ jsonSchema }) {
      delete jsonSchema.minLength;
      delete jsonSchema.maxLength;
      delete jsonSchema.pattern;
    },
  });
  return { name, ...(says && { description: says }), inputSchema };
}

export type Desk = ReturnType<typeof deskOf>;

/** Where the calls of all chats arrive, whichever way they come. */
export function deskOf(ports: Ports) {
  const { store, settings } = ports;
  const oneByOne = inTurn();

  function toolsOf(chat: Chat): Tool[] {
    const way = settings.ofChat(chat.id, chat.projectId);
    // Whoever opened a goal here, it could never be called ready without them.
    const goals = way.goals || store.goalChats.ofChat(chat.id).length > 0;
    const its = toolsFor({ ...way, goals }, { isHelper: chat.parentChatId !== null, isCalled: calledIn(store, chat.id) !== null });
    const presets = its.includes(helperStart) ? (ports.presets?.(chat) ?? []) : [];
    return [...its.map((one) => (one === helperStart && presets.length > 0 ? withPresets(presets) : one)), ...(ports.moreTools?.(chat) ?? [])];
  }

  async function run(one: Tool, chatId: string, input: unknown, gone: AbortSignal, isAgain: boolean): Promise<Answer> {
    try {
      const chat = store.chats.get(chatId);
      if (!chat || chat.archivedAt !== null) return no('This chat was put away, so nothing more is done for it. End your turn.');
      const given = one.shape.safeParse(input);
      if (!given.success) return no(faults(given.error, input));
      return await one.run({ ...ports, chat, input: given.data, gone, isAgain, inLine: (work) => oneByOne(chatId, work) });
    } catch (error) {
      if (error instanceof Refused) return (error.code === 'goal-asks' ? yes : no)(error.message);
      console.error(`${one.name} of chat ${chatId} failed:`, error);
      return no('CinderTrack could not do this, and the fault is its own. Try once more; if it fails again, go on without it and tell the person.');
    }
  }

  return {
    tools(chatId: string): Listed[] {
      const chat = store.chats.get(chatId);
      return chat ? toolsOf(chat).map(listed) : [];
    },
    /** Null: this chat has no such tool; or, for one that comes again (`isAgain`), nobody knows what became of it. */
    async call(chatId: string, name: string, input: unknown, gone: AbortSignal, isAgain = false): Promise<Answer | null> {
      const chat = store.chats.get(chatId);
      const one = chat && toolsOf(chat).find((tool) => tool.name === name);
      if (!one || (isAgain && !one.canTakeUp?.(ports, chatId))) return null;
      // Agents send calls side by side: "ready" then has to wait for the tests it was sent with.
      return one.beside ? run(one, chatId, input, gone, isAgain) : oneByOne(chatId, () => run(one, chatId, input, gone, isAgain));
    },
  };
}

const nearest = ['working', 'needs-you', 'ready', 'landing'];

/** The goal a call is about: the one the chat works on, before one that waits for somebody else. No tool names a goal, so none can be guessed. */
export function goalOf(store: Store, chat: Chat): GoalRow | null {
  const open = goalsOf(store, chat).filter(({ endedAt }) => endedAt === null);
  return open.sort((a, b) => nearest.indexOf(a.state) - nearest.indexOf(b.state))[0] ?? null;
}

/** The last changed first. */
function goalsOf(store: Store, chat: Chat): GoalRow[] {
  const ids = new Set(store.goalChats.ofChat(chat.id).map(({ goalId }) => goalId));
  return [...ids].map((id) => store.goals.get(id)!).sort((a, b) => b.changedAt - a.changedAt);
}

function noGoal(store: Store, chat: Chat): Answer {
  const [last] = goalsOf(store, chat);
  // Said before the way to open one, or a late call brings back what the person has just dropped.
  if (last) return no(`The goal "${last.title}" is over: ${last.state === 'dropped' ? 'the person dropped it. Do not go on with it' : 'it is done'}.`);
  return no(chat.parentChatId === null ? 'This chat has no goal. Open one with goal_open first.' : 'This chat has no goal to show anything for. Put it into your last message.');
}

function waits({ state }: GoalRow): Answer {
  if (state === 'needs-you') return yes('The goal waits for the person, who was asked something. End your turn: the answer comes as a message.');
  if (state === 'ready') return no('The goal is ready already, and the person looks at it. End your turn.');
  return no('CinderTrack is landing the goal. Leave its files alone and end your turn.');
}

/** Told once; what is open is for the agent to judge (`goals.end`). */
const anyway = 'If the person wants it over as it is, or what is open is not of this goal, call goal_ready once more: that ends it.';
const changedSinceShown = (says: string): Answer => no(`Not ended: files have changed since you showed it. ${says} ${anyway}`);

/** What came of `goal_ready` for a goal that was ready already. */
function ended(goal: GoalRow, answer: Exclude<End, { why: 'missing' }>): Answer {
  if (answer.ok) return yes('The goal is over.');
  switch (answer.why) {
    case 'word': return waits(goal);
    case 'blind': return no(`Not ended: without Git nobody can tell what is merged. ${anyway}`);
    case 'out': {
      const names = answer.out.map(({ branch, folder, files, lacks }) => `${branch ?? folder} (${[lacks && `not in ${lacks}`, files.length > 0 && `not committed: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`].filter(Boolean).join('; ')})`);
      return no(`Not ended: not all of it is merged yet: ${names.join(', ')}. Files that another chat left open there are not yours to commit. ${anyway} If work of this goal is left, tell the person: the button of the goal lands what is in its own folder.`);
    }
  }
}

/** What came of a claim. Of a red command the end of its output goes along, enough to find the fault by. */
function seen({ kind, ok, old, text, command, value, target, found, fixed }: Proof): Answer {
  const output = `The end of its output:\n${text.slice(-1500)}`;
  if (old) return no('The files changed while it ran, so it does not count. Show it again once nothing changes them.');
  if (kind === 'missing') return yes('Noted, and the person will see it.');
  if (found !== undefined) return ok ? yes('Noted.') : no(`Noted, but ${found - fixed!} of ${found} faults are not mended. Show it again when they are.`);
  if (kind === 'tests') return ok ? yes(`The tests passed: ${command}.`) : no(`The tests failed: ${command}. Mend it and show them again. ${output}`);
  if (value === undefined) return no(`The command printed no number: ${command}. ${output}`);
  if (ok) return yes(target ? `Measured ${value}, which meets ${target}.` : `Measured ${value}.`);
  if (isUnclear({ value, target })) return no(`It does not count: "${value}" can be read in more than one way against "${target}". Let the command print it plainly. ${plainly} ${output}`);
  return no(`Measured ${value}, which misses ${target ?? 'its mark, because the command did not run'}. ${output}`);
}

/** On the command line it comes as text. */
function asJson(value: unknown): unknown {
  try {
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    return value;
  }
}

function faults(error: z.ZodError, input: unknown): string {
  const said = error.issues.map(({ path, message }) => {
    const [name] = path;
    if (name === undefined) return message;
    const isThere = typeof input === 'object' && input !== null && (input as Record<PropertyKey, unknown>)[name] !== undefined;
    return isThere ? `${path.join('.')}: ${message}` : `${String(name)} is missing`;
  });
  return `Nothing was done. ${said.join('; ')}.`;
}
