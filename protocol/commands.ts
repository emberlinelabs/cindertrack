import { z } from 'zod';

import { AnswerSchema, AttachmentSchema, NumberedEventSchema } from './events.ts';
import { typed } from './tagged.ts';

/**
 * How freely an agent may act: `ask` before every act that changes something, `edits` lets it change files of the project, `auto` lets the
 * provider's own judge decide, `free` never asks, `read` changes nothing, `plan` only plans, `fenced` never asks and
 * the operating system keeps it in its folder (`StartInput.fence`). An adapter says which of them its agent has.
 */
export const PermissionSchema = z.enum(['ask', 'edits', 'auto', 'free', 'read', 'plan', 'fenced']);
export type Permission = z.infer<typeof PermissionSchema>;

export const AgentOptionsSchema = z.object({
  /** Null: the agent's own default. */
  model: z.string().nullable(),
  effort: z.string().nullable(),
  permission: PermissionSchema,
  fast: z.boolean(),
  /** One of the person's own agents or profiles, by its name, as which the chat begins (`GET /api/agent-files/as`). It never changes afterwards. */
  as: z.string().max(200).optional(),
  /** With which of the person's accounts it works (`protocol/accounts.ts`), where they have several. It never changes afterwards. Left out by whoever begins a chat: as the settings say. No agent is told. */
  account: z.string().max(60).optional(),
  /** "As much as it takes": the steps its effort may take, from little to much, and `effort` is the one it stands at. The core climbs them (`core/goals/climb.ts`); no agent is told. */
  climbs: z.array(z.string().max(60)).max(12).optional(),
});
export type AgentOptions = z.infer<typeof AgentOptionsSchema>;

/** A message on its way to an agent. The id comes from whoever wrote it and makes sending twice harmless. */
export const OutgoingSchema = z.object({
  id: z.string(),
  text: z.string(),
  files: z.array(AttachmentSchema),
  /** `app`: written by CinderTrack (a helper's report, a sent-back goal). An agent's own judge must not take it for the person's will. */
  from: z.enum(['person', 'app']).optional(),
  /** It waits until then, also while the queue is held. `plan`: that is when the plan begins anew. An agent is never told. */
  later: z.object({ at: z.number(), plan: z.boolean().optional() }).optional(),
  /** The page on which somebody is changing it, by a name of its own: until they are done it does not go. An agent is never told. */
  changing: z.string().optional(),
});
export type Outgoing = z.infer<typeof OutgoingSchema>;

/** A tool of ours as an agent sees it. */
export const OfferSchema = z.object({ name: z.string(), description: z.string().optional(), inputSchema: z.record(z.string(), z.unknown()) });
export type Offer = z.infer<typeof OfferSchema>;

/** What a tool says back. `picture`: base64. */
export const ToolAnswerSchema = z.object({ ok: z.boolean(), text: z.string(), picture: z.object({ mime: z.string(), data: z.string() }).optional() });
export type ToolAnswer = z.infer<typeof ToolAnswerSchema>;

/** A folder of ours that agents have no business in. `open`: what in it is for them, a "*" for one name; `secrets`: patterns of what must not be read, for agents that take no exceptions. */
const ClosedSchema = z.object({ folder: z.string(), open: z.array(z.string()), secrets: z.array(z.string()) });
export type Closed = z.infer<typeof ClosedSchema>;

/**
 * Where an agent may write and what it may not read, held by the operating system: whole paths. `closed` cannot be written although it lies in `write`; `shown`
 * can be read although it lies in `hidden`. The network is not held.
 */
const FenceSchema = z.object({ write: z.array(z.string()), closed: z.array(z.string()), hidden: z.array(z.string()), shown: z.array(z.string()), /** Its own caches and temporary files, in `write` too. */ cache: z.string() });
export type Fence = z.infer<typeof FenceSchema>;

export const StartInputSchema = z.object({
  chatId: z.string(),
  adapter: z.string(),
  folder: z.string(),
  options: AgentOptionsSchema,
  /** Go on with a session of the agent; `asNew` leaves the old one as it is and begins a branch of it. */
  resume: z
    .object({
      agentSession: z.string(),
      asNew: z.boolean(),
      /** The last row that stays when the chat was taken back, by its item id. An agent that cannot cut there refuses with `cannot-cut`. */
      upTo: z.string().optional(),
    })
    .nullable(),
  /** Only with the permission `fenced`, and always with it. */
  fence: FenceSchema.optional(),
  /** Fixed when the chat begins: changing them in a chat would throw its prompt cache away. */
  skills: z.array(z.object({ id: z.string(), folder: z.string() })),
  helpers: z.boolean(),
  /** How many layers of its own helpers may stand under the agent. Left out: what it does by itself. */
  layers: z.number().int().min(1).optional(),
  /** The agent may name itself in commits and pull requests. Left out: its own settings say. */
  creditLines: z.boolean().optional(),
  /** How the agent reaches the goal tools; null when it gets none. `address` is loopback only. */
  tools: z.object({ address: z.string(), token: z.string(), names: z.array(z.string()) }).nullable(),
  /** What the core gives in place of `tools`: the runner offers these at an address of its own, which it writes into `tools`. */
  offers: z.array(OfferSchema).optional(),
  /** What the chat was begun as: the words of that agent, or the settings of a profile. */
  as: z.object({ name: z.string(), words: z.string(), settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional() }).optional(),
  /** Say after a turn what the person may want to write next, where the agent can. */
  suggests: z.literal(true).optional(),
  /** Write the summary while the agent works, shortly before the context is full, where the agent can. */
  notesAhead: z.literal(true).optional(),
  /** Tool servers of the person's own, by name, that this chat does without. */
  serversOff: z.array(z.string()).optional(),
  /**
   * The project lies on another computer. The agent gets no tool of its own for files and commands, and nothing the person or a folder added to it here (tool servers, hooks,
   * plugins, skills): all of that would work on this one. What it gets is in `tools`. Only for one with `Abilities.handsOff`.
   */
  handsOff: z.literal(true).optional(),
  /** Words the agent is told once, before the first message. */
  preface: z.string().nullable(),
  /** Whether the session in `resume` has heard the preface already. Left out: it has. One begun in the agent's own program has not. */
  prefaceTold: z.boolean().optional(),
  /**
   * What the session in `resume` was begun with, where `preface` or `skills` are others by now. For an agent that has to be given them with each of its
   * processes. Left out: the same.
   */
  begunWith: z.object({ preface: z.string().nullable(), skills: z.array(z.object({ id: z.string(), folder: z.string() })) }).optional(),
  /** What was said in the chat before this agent came, or while another one was in its place. Told once, ahead of the first message, so that it stands in the session from then on. */
  told: z.string().optional(),
  /** The folders besides `folder` the agent may work in. */
  moreFolders: z.array(z.string()),
  /** Where the agent has no business, whatever its mode: our own data (`adapters/closed.ts`). Left out: nowhere. */
  closed: z.array(ClosedSchema).optional(),
  environment: z.record(z.string(), z.string()),
  /** Where outputs are kept whole that are too long for a row. It stays when the runner goes. */
  outputs: z.string().optional(),
  /** What the person agreed to of all that the project's folder brings along (`adapters/brings.ts`), by its ids, and the rules of its chats that we keep ourselves (`adapters/kept.ts`). Left out: nothing. */
  agreed: z.array(z.string()).optional(),
  /** Words of the person for the agent's command line. */
  moreArgs: z.array(z.string()).optional(),
  /** A folder of its own for what the adapter has to write for this chat; the runner names it and removes it. */
  scratch: z.string().optional(),
  /**
   * A key of the person pays for this run, not their plan. `keyFile`: where it stands; the key itself is in nothing that is written or started.
   * `budget`: so many US dollars, and the agent ends its turn after the step that reaches them, also while no core is there.
   */
  credits: z.object({ keyFile: z.string(), budget: z.number().positive() }).optional(),
  /** The agent's own program runs in a terminal beside the chat, on this very conversation (`Abilities.sharesTerminal`). */
  inTerminal: z.literal(true).optional(),
  /** Tokens a goal may still use, for agents that can hold themselves to it (`LiveAgent.cap`). */
  tokenCap: z.number().int().positive().nullable().optional(),
  /** An agent the person named by a command line; then `adapter` is `acp:<name>`. */
  ownAgent: z.object({ name: z.string(), label: z.string().optional(), command: z.string() }).optional(),
  /** The card of an agent the person has added; then `adapter` is `own:<name>`. Whoever uses it reads it anew. */
  ownCard: z.record(z.string(), z.unknown()).optional(),
});
export type StartInput = z.infer<typeof StartInputSchema>;

export const RunnerCommandSchema = z.discriminatedUnion('type', [
  typed('send', { message: OutgoingSchema }),
  typed('steer', { message: OutgoingSchema }),
  typed('stop', {}),
  typed('stop-background', { backgroundId: z.string() }),
  typed('answer', { askId: z.string(), answer: AnswerSchema }),
  typed('change', { options: AgentOptionsSchema.partial() }),
  /** `keep`: what the summary has to hold. An agent that takes no such words folds as it always does. */
  typed('fold', { keep: z.string().optional() }),
  /** Takes a message back that the agent was given and has not read. The answer is an error `too-late` when it has. */
  typed('take-back', { messageId: z.string() }),
  /** A rule that we keep ourselves was taken back: the agent's chat asks again from now on. */
  typed('forget', { choiceId: z.string() }),
  typed('cap', { tokens: z.number().int().positive().nullable() }),
  /** What this message was steered into makes way for it: the agent reads it at once. */
  typed('now', { messageId: z.string() }),
]);
export type RunnerCommand = z.infer<typeof RunnerCommandSchema>;

/** A command, and since when it runs. */
const RunSchema = z.object({ command: z.string(), folder: z.string(), since: z.number() });
export type Run = z.infer<typeof RunSchema>;

/** What a command in the background has printed so far. */
export const PrintedSchema = z.object({
  text: z.string(),
  /** So much came before it and is left out. */
  cut: z.number().optional(),
  /** `text` was read in this file, which the command writes into or waits for; its agent sees nothing of it. */
  file: z.string().optional(),
  /** The agent tells no more of it until the command has ended. */
  untold: z.literal(true).optional(),
});
export type Printed = z.infer<typeof PrintedSchema>;

/** Core to runner, one JSON a line. */
export const ToRunnerSchema = z.discriminatedUnion('type', [
  typed('attach', { token: z.string(), after: z.number().int().nonnegative() }),
  typed('do', { id: z.string(), command: RunnerCommandSchema }),
  typed('confirm', { seq: z.number().int().nonnegative() }),
  typed('ping', { id: z.string() }),
  /** Somebody looks at what this command in the background prints. Nothing of it is written down. A runner from before does not answer. */
  typed('printed', { id: z.string(), backgroundId: z.string(), run: RunSchema }),
  /** What became of a `call`. Null: this core knows nothing of it, so nobody knows whether the last one did it. */
  typed('called', { id: z.string(), answer: ToolAnswerSchema.nullable() }),
  typed('close', {}),
]);
export type ToRunner = z.infer<typeof ToRunnerSchema>;

/** Runner to core, one JSON a line. `done` without `error`: it is on disk and carried out. */
export const FromRunnerSchema = z.discriminatedUnion('type', [
  typed('here', { chatId: z.string(), pid: z.number(), last: z.number().int(), busy: z.boolean() }),
  typed('event', { numbered: NumberedEventSchema }),
  typed('done', { id: z.string(), error: z.object({ code: z.string(), text: z.string() }).optional() }),
  typed('pong', { id: z.string() }),
  /** Null: the agent does not tell. */
  typed('printed', { id: z.string(), printed: PrintedSchema.nullable() }),
  /** The agent uses a tool of ours. `again`: a core was told of it before, perhaps another one. */
  typed('call', { id: z.string(), name: z.string(), input: z.unknown(), again: z.boolean() }),
  /** The agent no longer waits for the answer. */
  typed('hung-up', { id: z.string() }),
  /** The last word before the line is cut: another core has taken over. Who hears it does not come back. */
  typed('cut', { why: z.literal('taken-over') }),
]);
export type FromRunner = z.infer<typeof FromRunnerSchema>;
