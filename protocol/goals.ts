import { z } from 'zod';

import { AttachmentSchema, DoingSchema } from './events.ts';
import { LandedSchema, LandingStepSchema, StuckSchema } from './landing.ts';
import { WayShownSchema, WorkflowSchema } from './workflows.ts';

/** How thoroughly work is checked before a person sees it. A level only sets the switches below; `plain` leaves the agent as it comes, `own` is a set of switches changed by hand. */
export const LevelSchema = z.enum(['plain', 'saver', 'balanced', 'thorough', 'own']);
export type Level = z.infer<typeof LevelSchema>;

export const SkillIdSchema = z.enum(['lean', 'try-it', 'read-again', 'land', 'explain']);
export type SkillId = z.infer<typeof SkillIdSchema>;
/** As "@name" in a message calls them (`placesOf`). */
export const namedSkills = SkillIdSchema.options.map((id) => ({ name: id, slug: id }));

export const ProofKindSchema = z.enum(['tests', 'measure', 'read', 'tried', 'missing']);
export type ProofKind = z.infer<typeof ProofKindSchema>;

/** As many as Claude allows by itself. */
export const standardLayers = 3;
export const mostLayers = 5;

export const DelegationSchema = z.object({
  /** `any`: whichever agent is named; one that names none gets its own kind, as with `same`. */
  how: z.enum(['off', 'same', 'any', 'chosen']),
  /** For `chosen`: each provider with the dearest model it may use, null for any, and how many of its helpers work at once within `atOnce`; left out: as many as that. */
  providers: z.array(z.object({ adapter: z.string(), upTo: z.string().nullable(), atOnce: z.number().int().min(1).max(8).optional() })),
  /** How many work at once; null: as many as there are asked for. */
  atOnce: z.number().int().min(1).max(8).nullable(),
  /** How many layers of its own helpers an agent may have under it, where it can be held to that; 1: they call none. Left out: `standardLayers`. */
  layers: z.number().int().min(1).max(mostLayers).optional(),
  /** An agent that works without asking the person may answer what its helpers ask permission for, each time for that once. Left out: only the person does. */
  parentAllows: z.boolean().optional(),
});

/** Beside these: all that the level asks for is proven, tests among it, and nothing was decided without the person. */
export const AloneSchema = z.object({
  /** Another agent has read it and left no fault. */
  read: z.boolean(),
  lines: z.number().int().positive(),
  files: z.number().int().positive(),
  /** Files that it must not touch, as `package.json`, `migrations/**`. A folder means all in it. */
  never: z.array(z.string().max(300)).max(100),
});
export type Alone = z.infer<typeof AloneSchema>;

/** Who commits the work of a goal before it is merged: CinderTrack, as one commit, or the agent that did it. */
export const CommitterSchema = z.enum(['app', 'agent']);
export type Committer = z.infer<typeof CommitterSchema>;

export const LandingSchema = z.object({
  /** `merge`: here alone, without a push; in the project's own folder that is a commit. */
  how: z.enum(['commit', 'merge-push', 'pull-request', 'merge']),
  /** The branch it goes into; null: the one the goal was cut from. */
  into: z.string().nullable(),
  /** A command of the project that runs after a merge, such as a build. */
  after: z.string().nullable(),
  /** Which goals land without a press; left out or null: none. Only a project has it, never all of them. */
  alone: AloneSchema.nullable().optional(),
  /** Who commits when a person presses; left out: the agent, where it can. Where nobody presses, or a key does, it is always the app. */
  commits: CommitterSchema.optional(),
});
export type Landing = z.infer<typeof LandingSchema>;

/** "How it works", for all projects or for one. */
export const WaySchema = z.object({
  level: LevelSchema,
  /** One of the person's own in the place of a level, whole; `level` is `own` then. Null: the level says what is checked. */
  workflow: WorkflowSchema.nullable(),
  /** What `goal_ready` asks for. `read` counts only for a change over `readFrom`. */
  wants: z.array(ProofKindSchema),
  readFrom: z.object({ lines: z.number().int(), files: z.number().int() }),
  skills: z.record(SkillIdSchema, z.boolean()),
  delegation: DelegationSchema,
  /** Agents may open goals. Off: none of those tools, nothing said before the first message, and the agent has its own helpers as its maker gives them. A goal that a person or a program opens is worked on all the same. */
  goals: z.boolean(),
  /** "Agents may build screens": the three tools of surfaces and the skill that tells how to draw, whatever the level. */
  surfaces: z.boolean(),
  /** Try after each goal that is ready what its tests hold. It costs no plan, only the computer. */
  holds: z.boolean(),
  /** Shares of the plan's week, from 0 to 1; null: no cap. */
  caps: z.object({ goal: z.number().nullable(), chat: z.number().nullable() }),
  landing: LandingSchema,
  /** The command that tests this project; null: the agent names one. */
  tests: z.string().nullable(),
  /** An agent goes on with what it recommends after so many minutes without an answer, or in the next morning; null: it waits for ever. */
  goOnAfter: z.union([z.number().int().positive(), z.literal('morning')]).nullable(),
  /** New chats in which nobody chose an effort begin with little, and get more only after a proof has failed. */
  climbs: z.boolean(),
});
export type Way = z.infer<typeof WaySchema>;

export const GoalStateSchema = z.enum(['working', 'needs-you', 'ready', 'landing', 'done', 'dropped']);
export type GoalState = z.infer<typeof GoalStateSchema>;

/** So many pictures go with one trial: a few screens in two sizes, and no album. */
export const mostProofPictures = 4;
/** Copies that stay when the folder of the trial is thrown away. */
const ProofPictureSchema = AttachmentSchema.extend({ caption: z.string().optional() });
export type ProofPicture = z.infer<typeof ProofPictureSchema>;

export const ProofSchema = z.object({
  id: z.string(),
  round: z.number().int(),
  kind: ProofKindSchema,
  text: z.string(),
  ok: z.boolean(),
  /** Files changed since: it has to be shown again. */
  old: z.boolean(),
  command: z.string().optional(),
  value: z.string().optional(),
  target: z.string().optional(),
  found: z.number().optional(),
  fixed: z.number().optional(),
  /** What whoever tried it saw. Left out: none. */
  pictures: z.array(ProofPictureSchema).optional(),
  chatId: z.string().nullable(),
  at: z.number(),
});
export type Proof = z.infer<typeof ProofSchema>;

/** What a list shows of a goal. */
export const GoalLineSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  leadChatId: z.string(),
  title: z.string(),
  state: GoalStateSchema,
  round: z.number().int(),
  /** For `needs-you`: what is asked, with answers to press. */
  question: z.object({ id: z.string(), text: z.string(), options: z.array(z.string()), /** The command it is about, with which `text` ends. */ command: z.string().optional(), pictures: z.array(AttachmentSchema.extend({ caption: z.string().optional() })).optional(),
    /** The option its agent recommends, and when it goes on with that if nobody answers. */
    recommends: z.string().optional(), goesOnAt: z.number().optional() }).nullable(),
  /** One line of what is known, such as "16.4 ms, tests pass". Made by the core from proofs, never by an agent. */
  known: z.array(z.object({ kind: ProofKindSchema, ok: z.boolean(), value: z.string().optional() })),
  adapter: z.string(),
  model: z.string().nullable(),
  /** What the maker does right now. */
  doing: DoingSchema.nullable(),
  /** Share of the plan's week, null when the provider has no meter. */
  used: z.number().nullable(),
  /** Only while it lands. */
  step: LandingStepSchema.optional(),
  /** The name of the key with which a program outside began it; left out for one of the person's own. */
  byKey: z.string().optional(),
  /** So many questions it went on without an answer to (`GoalSchema.decided`). Left out: none. */
  decidedAlone: z.number().int().optional(),
  /** How many pieces have been tried without (`HoldsSchema`), and -1 once the trial is over: whoever has the goal open asks again when it is another one. */
  tried: z.number().int().optional(),
  changedAt: z.number(),
  /** Only while it is worked on: `changedAt`, moved on by the time nobody worked. */
  since: z.number().optional(),
  startedAt: z.number(),
  /** It is to land, and others land into the same branch before it: 1 is next. */
  waitsToLand: z.number().int().optional(),
  /** It lands without a press at this time, unless the person says no before. */
  landsAt: z.number().optional(),
  /** The person has pressed, and its agent commits first. Then it lands. */
  commitsFirst: z.literal(true).optional(),
  /** It has landed without a press, and the person has not seen it yet. */
  landedAlone: z.literal(true).optional(),
  /** Its landing is being taken back, was, or could not be: then its page says why. */
  back: z.enum(['doing', 'done', 'stuck']).optional(),
});
export type GoalLine = z.infer<typeof GoalLineSchema>;

const FileSchema = z.object({ path: z.string(), added: z.number(), removed: z.number() });

/** A goal opened. */
/** Whether the tests that prove a goal fail without its change, and which pieces of it none of them would miss. Tried by the core in a copy. */
export const HoldsSchema = z.object({
  /** The id of the proof it was tried with. */
  proof: z.string(),
  state: z.enum(['running', 'done', 'cannot']),
  why: z.enum(['no-copy', 'not-in-a-copy', 'only-tests', 'too-slow']).optional(),
  whole: z.enum(['held', 'not-held']).nullable(),
  /** The largest first. `from` and `to` are lines of the file as it is now, `to` before `from` where lines only went. `held` null: not tried. */
  pieces: z.array(z.object({ path: z.string(), from: z.number().int(), to: z.number().int(), added: z.number().int(), removed: z.number().int(), held: z.boolean().nullable() })),
  took: z.number(),
});
export type Holds = z.infer<typeof HoldsSchema>;

export const GoalSchema = GoalLineSchema.extend({
  wish: z.string(),
  proofs: z.array(ProofSchema),
  /** What only this goal changed. */
  files: z.array(FileSchema),
  /**
   * In the person's own checkout: files that differ too, and are not the goal's alone or nobody knows whose. They land only if the person says
   * so for each. `by`: other chats that were seen to change it. `before`: it was being changed when the goal began. `committed`: it stands in a
   * commit that is on no server, so that a push takes it along. `late`: it changed after the proof, so it cannot go along. `mark` stands for its content.
   */
  apart: z.array(FileSchema.extend({ mark: z.string(), by: z.array(z.string()), before: z.boolean(), committed: z.boolean(), late: z.boolean() })),
  /** Each agent once: `round` is the last it worked in, `rounds` all that are known, and `took` and `used` are of all of them together. */
  turns: z.array(z.object({ chatId: z.string(), round: z.number().int(), rounds: z.array(z.number().int()).optional(), role: z.enum(['maker', 'reader', 'breaker']), adapter: z.string(), model: z.string().nullable(), took: z.number(), used: z.number().nullable() })),
  /** US dollars a key paid for it, beside `used`; null where a price is not known. Left out: no key paid for any of it. */
  paid: z.number().nullable().optional(),
  cap: z.number().nullable(),
  branch: z.string().nullable(),
  landing: LandingSchema,
  /**
   * What the button would do, said over it: `text` in the person's language as far as the core has it, `key` and `values` for all others. Null:
   * there is nothing to press, or it cannot be known now. Of a goal that is done: its code is still on its own branch alone, and this would merge it.
   */
  lands: z.object({ key: z.string(), values: z.record(z.string(), z.union([z.string(), z.number()])), text: z.string(), /** Stands for all of this, to be sent with the press. */ seen: z.string(), /** Nothing of the goal differs: what is said in place of `text` as long as the person takes no file along. A press then only ends it. */ nothing: z.string().optional(),
    /** So many files are not committed yet, and who does it as the project has it (`Landing.commits`). `agent`: its agent can be asked; else it is the app. `then`: what comes after, '' for nothing. Left out: there are none. */
    commits: z.object({ files: z.number().int(), by: CommitterSchema, agent: z.boolean(), then: z.string() }).optional() }).nullable(),
  /**
   * Ready, and its worktree goes with the landing: files in it that Git ignores, so that they are not in the commit. While there are `files`, `more`
   * than these counted, the worktree stays, unless the person wants them brought into the project's folder. `again` can be made again and goes.
   */
  ignored: z.object({ files: z.array(z.string()), more: z.number().int(), again: z.array(z.object({ path: z.string(), bytes: z.number().nullable() })) }).nullable(),
  /** What the commit of its landing says, and the pull request; the person may change it before they press. */
  message: z.string().optional(),
  /** What the last landing could not get past, until the next one begins; `text` as in `lands`. */
  stuck: z.object({ why: StuckSchema, text: z.string() }).nullable(),
  /** What its landing did. */
  landed: z.object({ what: LandedSchema, text: z.string() }).nullable(),
  /**
   * What taking its landing back would do: undo so many `commits` in the branch `into` by a new one, and push to `server` where that is not null, with
   * `others` commits of the person that are not there yet. `keeps`: the branch on a server that will have the work all the same. Null: it has not landed here, or is taken back, or its commits are not in the branch.
   */
  takesBack: z.object({ commits: z.number().int(), into: z.string(), server: z.string().nullable(), others: z.number().int(), keeps: z.string().optional(), /** To be sent with the press. */ seen: z.string() }).nullable(),
  /** What the level still asks for before it can be ready. */
  missing: z.array(ProofKindSchema),
  /** The way it takes through a workflow of the person's own, as its files are now. Left out: it has none, or is over. */
  workflow: WayShownSchema.optional(),
  /** Test commands that were red the last time they ran in this round, beside the one that proves it. */
  red: z.array(z.string()).optional(),
  /** The project has set no command that tests it, and this is plainly the one. */
  offers: z.string().optional(),
  holds: HoldsSchema.optional(),
  /** Of one that climbs: its efforts, and what the core had seen each time. */
  efforts: z.array(z.object({ effort: z.string(), from: z.number(), why: z.enum(['begin', 'red', 'not-ready', 'stopped', 'faults', 'sent-back']) })).optional(),
  /** What it went on with because nobody answered: `answer` is what its agent recommended. Left out: nothing. */
  decided: z.array(z.object({ id: z.string(), question: z.string(), answer: z.string(), options: z.array(z.string()), at: z.number() })).optional(),
});
export type Goal = z.infer<typeof GoalSchema>;

/**
 * `GET /api/chats/:id/home`: what would bring the work of a chat home that has a folder of its own and no goal, as `lands` says it of one that has.
 * Empty: there is nothing to bring, or a goal speaks for it.
 */
export const ChatHomeSchema = z.object({ ways: z.array(z.object({ how: LandingSchema.shape.how, lands: GoalSchema.shape.lands.unwrap() })) });
export type ChatHome = z.infer<typeof ChatHomeSchema>;
