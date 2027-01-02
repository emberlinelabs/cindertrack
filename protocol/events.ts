import { z } from 'zod';

import { kinded, typed } from './tagged.ts';

const maybeText = z.string().optional();
const maybeNumber = z.number().optional();

/**
 * What an adapter tells about its agent. The runner numbers these and writes them down; the core folds them into rows (`items.ts`).
 * They only ever gain fields: a runner of yesterday may still be talking to a core of today.
 */

/** A file or picture that goes with a message. `path` is on the machine the agent works on. */
export const AttachmentSchema = z.object({ name: z.string(), mime: z.string(), path: z.string(), bytes: z.number() });
export type Attachment = z.infer<typeof AttachmentSchema>;
/** What goes with one message, for the page and the core: three rows of four on a phone, each as large as its camera makes a photo at most. */
export const mostAttached = { files: 12, bytes: 12_000_000 };
/** A picture that stands in a talk: with more than 20 of them Claude refuses any that has a side over 2,000, and at any time one over 10 MB in base64. */
export const mostPicture = { side: 2000, bytes: 7_000_000 };

export const FileChangeSchema = z.object({
  path: z.string(),
  how: z.enum(['new', 'edit', 'delete', 'move']),
  from: maybeText,
  /** Unified diff without file headers, cut at 64 KB. */
  diff: maybeText,
  added: maybeNumber,
  removed: maybeNumber,
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const PlanStepSchema = z.object({ text: z.string(), state: z.enum(['open', 'doing', 'done']) });

/** One thing the agent did, by what it means to a person. A tool nobody knows is `other`, with its name and input. */
export const ActSchema = z.discriminatedUnion('kind', [
  kinded('run', { command: z.string(), folder: maybeText, note: maybeText }),
  kinded('read', { path: z.string(), from: maybeNumber, to: maybeNumber }),
  kinded('change', { files: z.array(FileChangeSchema) }),
  kinded('search', { query: z.string(), where: maybeText }),
  kinded('fetch', { address: z.string() }),
  /** `effort`: the one it was called with; left out: nobody named one. */
  kinded('helper', { title: z.string(), agent: maybeText, model: maybeText, effort: maybeText, wish: maybeText }),
  kinded('plan', { steps: z.array(PlanStepSchema) }),
  kinded('other', { name: z.string(), input: z.unknown() }),
]);
export type Act = z.infer<typeof ActSchema>;

/** What an agent is at right now, for a list: "reads x", "runs y". The verb is the reader's, in their language. */
export const DoingSchema = z.object({ kind: z.enum(['run', 'read', 'change', 'search', 'fetch', 'helper', 'plan', 'other', 'fold']), text: z.string(), /** When it began. Only of `fold`: the agent makes its context shorter, and has no text for it. */ since: maybeNumber });
export type Doing = z.infer<typeof DoingSchema>;

/** How an agent's own goal stands, in one word for all of them. `unknown`: the agent said something we have no word for. */
export const StandsSchema = z.enum(['at-work', 'paused', 'stuck', 'reached', 'unknown']);
export type Stands = z.infer<typeof StandsSchema>;

/** `text` is cut at 64 KB from the middle; `cut` says how many characters are missing. */
export const OutputSchema = z.object({
  text: maybeText,
  cut: maybeNumber,
  /** Where all of it lies when something was cut out, for `GET /api/chats/:id/whole/:item`. */
  whole: z.object({ path: z.string(), bytes: z.number(), lines: z.number() }).optional(),
  exitCode: z.number().nullable().optional(),
  pictures: z.array(AttachmentSchema).optional(),
});
export type Output = z.infer<typeof OutputSchema>;

/** Every field the agent sent with its request, so that nothing a person should see is ever left out. */
export const FieldSchema = z.object({ name: z.string(), value: z.string() });

/** The id of a choice begins so when we keep its rule ourselves, for exactly what was asked (`adapters/kept.ts`), and no agent hears of it. */
export const keptMark = 'kept:';
/** And so when it is for all commands that begin with the words behind the mark (`core/permissions/judge.ts`). */
export const beginsMark = 'begins:';
export const isBeginning = (choiceId: string): boolean => choiceId.startsWith(beginsMark);
export const isKept = (choiceId: string): boolean => choiceId.startsWith(keptMark) || isBeginning(choiceId);
export const ChoiceSchema = z.object({
  id: z.string(),
  allows: z.boolean(),
  lasts: z.enum(['once', 'turn', 'chat', 'project', 'always']),
  /** What exactly is allowed from then on, in the agent's own words, for choices that last. */
  rule: maybeText,
});

/**
 * What a person has to have seen before they can choose. An agent can name them; the core adds every picture of the words the agent wrote
 * since the person's last message, so that no question ever stands there without what it is about. They are shown first, then the choices.
 * One that cannot be shown has 0 `bytes`: its `path` is an address of the web, or empty, and then its `name` says what the agent wrote.
 */
const toSee = { pictures: z.array(AttachmentSchema.extend({ caption: maybeText })).optional() };

export const AskSchema = z.discriminatedUnion('kind', [
  kinded('permission', {
    act: ActSchema,
    fields: z.array(FieldSchema),
    /** The agent's own reason. Shown as a quote of the agent, never as words of the app. */
    reason: maybeText,
    choices: z.array(ChoiceSchema),
    helper: maybeText,
  }),
  kinded('question', {
    /** CinderTrack itself asks, not the agent. */
    from: z.literal('app').optional(),
    questions: z.array(z.object({
      id: z.string(),
      text: z.string(),
      /** One or two words that name it. */
      label: maybeText,
      options: z.array(z.object({ id: z.string(), label: z.string(), note: maybeText, picture: AttachmentSchema.optional() })),
      many: z.boolean(),
      free: z.boolean(),
      /** The answer is hidden while it is typed, and is kept nowhere. */
      secret: z.boolean().optional(),
      /** Ids of the options that are chosen already when the card is drawn: what the agent recommends. */
      suggests: z.array(z.string()).optional(),
      /** The options are commands, shown letter for letter. A yes to one lets it run. */
      commands: z.literal(true).optional(),
    })),
    /** The agent begins with what is suggested then, if nobody has answered; an answer still counts after that. */
    beginsAt: maybeNumber,
    ...toSee,
  }),
  kinded('plan', { text: z.string(), ...toSee }),
  /** A tool server of the agent wants something filled in (`schema`, JSON Schema of an object) or a page opened (`address`). */
  kinded('form', { server: z.string(), text: z.string(), schema: z.unknown().optional(), address: maybeText }),
]);
export type Ask = z.infer<typeof AskSchema>;

export const AnswerSchema = z.discriminatedUnion('kind', [
  kinded('choice', { choiceId: z.string(), note: maybeText }),
  kinded('replies', { replies: z.record(z.string(), z.object({ options: z.array(z.string()), text: maybeText })) }),
  kinded('plan', { agreed: z.boolean(), note: maybeText }),
  kinded('form', { sent: z.boolean(), values: z.record(z.string(), z.unknown()).optional() }),
]);
export type Answer = z.infer<typeof AnswerSchema>;

export const BackgroundItemSchema = z.object({
  id: z.string(),
  kind: z.enum(['command', 'helper', 'other']),
  title: z.string(),
  since: z.number(),
  canStop: z.boolean(),
  /** The agent does not call its turn over before this is. */
  holdsTurn: z.literal(true).optional(),
  /** The act that began it, when it is known. */
  itemId: maybeText,
  /** What a helper of the agent's own is at. The core adds it. */
  doing: DoingSchema.optional(),
  /** The beginning of the line it runs, where `title` says it in words. The core adds it. */
  command: maybeText,
  /** Its line runs tests, so its log may say how many are over. The core adds it. */
  runsTests: z.literal(true).optional(),
  /** What such a helper runs on, from the act that began it. The core adds both. */
  model: maybeText,
  effort: maybeText,
  /** The act that began the helper it works for (`itemId` of that one's item); left out: it works for the agent of the chat. */
  within: maybeText,
});
export type BackgroundItem = z.infer<typeof BackgroundItemSchema>;

/** What a context is made of. `messages`: what was said and done in the chat. */
export const ContextPartSchema = z.object({
  kind: z.enum(['system', 'tools', 'mcp', 'agents', 'memory', 'skills', 'messages', 'other']).catch('other'),
  tokens: z.number(),
  /** The largest of what is in it, where they have names: the files of its memory, the MCP servers. */
  of: z.array(z.object({ name: z.string(), tokens: z.number() })).optional(),
});
export type ContextPart = z.infer<typeof ContextPartSchema>;
/** In tokens. `parts`: as the agent itself reckons them, left out where it does not say. `foldsAt`: it compacts by itself when so much is in it. */
export const ContextSchema = z.object({ used: z.number(), size: z.number(), parts: z.array(ContextPartSchema).optional(), foldsAt: z.number().optional() });
export type Context = z.infer<typeof ContextSchema>;

const grows = { add: maybeText, full: maybeText };
/** The `helper` act whose agent did this; left out for the chat's own agent. */
const parent = maybeText;

/** Tools of ours of which one wants to see what is being written. */
export const seenInPieces: readonly string[] = ['surface_put'];

export const AgentEventSchema = z.discriminatedUnion('type', [
  /** `woken`: nobody wrote; background work of the agent began this turn. */
  typed('turn-began', { turnId: z.string(), woken: z.boolean().optional() }),
  typed('turn-over', { turnId: z.string(), how: z.enum(['done', 'stopped', 'failed', 'lost']), error: z.object({ code: z.string(), text: z.string() }).optional() }),
  typed('words', { itemId: z.string(), who: z.enum(['agent', 'person']), ...grows, files: z.array(AttachmentSchema).optional(), parent }),
  typed('thought', { itemId: z.string(), ...grows, parent }),
  /** `stopped`: it ended after a Stop, so one that failed was only cut off. The runner says so, no adapter. */
  typed('act', { itemId: z.string(), act: ActSchema, state: z.enum(['running', 'ok', 'failed', 'refused']), output: OutputSchema.optional(), stopped: z.literal(true).optional(), parent }),
  /**
   * A piece of the input of one of `seenInPieces` while the agent still writes it, before there is an act with this `itemId`. `at`: so many
   * characters came before it. Null: it broke off. It is for the eyes only: no row is made of it, and whoever missed one waits for the act.
   */
  typed('writing', { itemId: z.string(), tool: z.string(), at: z.number(), add: z.string().nullable() }),
  /** `until`: the agent stops waiting then, in milliseconds since 1970. */
  typed('ask', { askId: z.string(), itemId: maybeText, ask: AskSchema, until: maybeNumber }),
  typed('ask-over', { askId: z.string(), answer: AnswerSchema.nullable() }),
  /** Always the whole list; an empty one says that nothing runs. */
  typed('background', { items: z.array(BackgroundItemSchema) }),
  typed('used', {
    model: maybeText,
    /** Used beside the answer, by a helper or by a request of the program itself: `model` is not that of the turn. */
    aside: z.literal(true).optional(),
    input: z.number(),
    cacheRead: z.number(),
    cacheWritten: z.number(),
    output: z.number(),
    /** A key pays for it, not the person's plan. Left out: a plan does, or the agent does not say. */
    byKey: z.boolean().optional(),
    /** US dollars for just these tokens, where the provider tells that with them. */
    price: z.number().optional(),
    /** US dollars this run has cost so far, by the agent's own reckoning and with all it asked for beside its steps. Told at the end of a turn. */
    cost: z.number().optional(),
    /** Beside `cost`: a request was stopped before its answer began. What it cost nobody has said. */
    cut: z.literal(true).optional(),
    /** How long from now the provider keeps this in its cache, when that is known. */
    cacheMs: z.number().optional(),
    /** Without `parts`: what was said of them last still holds. */
    context: ContextSchema.optional(),
  }),
  /** The provider's own meters, as it tells them: `share` from 0 to 1. */
  typed('limits', { limits: z.array(z.object({ id: z.string(), share: z.number(), resetsAt: z.number().nullable(), blocked: z.boolean() })) }),
  /** The goal the agent keeps by itself (`/goal`); `text` null: none any more. `state` is the agent's own word, `stands` what it means; left out by older runners. */
  typed('native-goal', { text: z.string().nullable(), state: maybeText, reason: maybeText, used: maybeNumber, cap: z.number().nullable().optional(), stands: StandsSchema.optional() }),
  typed('identity', { agentSession: z.string(), model: maybeText }),
  /** What the person may want to write next. */
  typed('suggested', { text: z.string() }),
  /** How the agent stands now, when it changed without being asked to, such as after a plan was agreed. */
  typed('options', { model: maybeText, effort: maybeText, permission: z.enum(['ask', 'edits', 'auto', 'free', 'read', 'plan', 'fenced']).optional(), fast: z.boolean().optional() }),
  /** The agent begins to fold its context, or gave it up. Nobody has to say that it is over where `folded` or the end of the turn follows. */
  typed('folding', { on: z.boolean() }),
  /** No adapter says `early`: the core had it done, before the cache of the provider went cold; nor `fresh`: a new session goes on from here, nor `cleared`: one that knows nothing of what stands above. */
  typed('folded', { itemId: z.string(), reason: z.enum(['person', 'full', 'early', 'fresh', 'cleared']),
    /** What the agent still knows of all that, in Markdown. It may be told later, by the same `itemId`; left out where the agent does not say it. */ summary: maybeText,
    /** How full the context is now is not known before the next answer. */ blurs: z.literal(true).optional() }),
  typed('said', { itemId: z.string(), level: z.enum(['info', 'warning']), text: z.string(), /** What else there is to know, for whoever opens the line. */ more: z.string().optional() }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/** An event as it stands in the runner's file. `at` is milliseconds since 1970. */
export const NumberedEventSchema = z.object({ seq: z.number().int().positive(), at: z.number(), event: AgentEventSchema });
export type NumberedEvent = z.infer<typeof NumberedEventSchema>;

/** Reads an act of a newer or stranger version: what does not fit is kept as `other`, never dropped. */
export function readAct(value: unknown): Act {
  const read = ActSchema.safeParse(value);
  if (read.success) return read.data;
  const kind = value && typeof value === 'object' && 'kind' in value ? String(value.kind) : 'unknown';
  return { kind: 'other', name: kind, input: value };
}
