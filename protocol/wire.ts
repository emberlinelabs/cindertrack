import { z } from 'zod';

import { AgentOptionsSchema, OutgoingSchema } from './commands.ts';
import { AnswerSchema, AttachmentSchema, BackgroundItemSchema, DoingSchema, StandsSchema } from './events.ts';
import { CommitterSchema, GoalLineSchema, LandingSchema, LevelSchema } from './goals.ts';
import { CursorSchema, ItemSchema } from './items.ts';
import { HowShownSchema, ShowSchema } from './screen.ts';
import { surfaceActions, surfaceFrame, SurfaceLineSchema } from './surfaces.ts';
import { typed } from './tagged.ts';
import { WorkflowSchema } from './workflows.ts';

/** A helper's course. A chat that has ended goes on as any other when a person writes in it: then its own `state` says what it does. */
export const HelperLineSchema = z.object({
  state: z.enum(['waiting', 'running', 'ended']),
  /** Of one that waits: 1 is the next to begin. */
  place: z.number().int().nullable(),
  beganAt: z.number().nullable(),
  /** Who has to answer it now; `parent`: an agent, and the person may be first. */
  asks: z.enum(['parent', 'person']).nullable(),
  endedAt: z.number().nullable(),
  how: z.enum(['done', 'failed', 'stopped', 'lost']).nullable(),
  name: z.string(),
  goalId: z.string().nullable(),
  role: z.enum(['reader', 'breaker']).nullable(),
});
export type HelperLine = z.infer<typeof HelperLineSchema>;

/** The issue at GitHub a chat works on. `open`: as it was when it was last looked at; left out until then. */
export const IssueOfChatSchema = z.object({ number: z.number().int().positive(), title: z.string().max(256), address: z.string().max(500).regex(/^https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/issues\/\d+$/), open: z.boolean().optional() });
export type IssueOfChat = z.infer<typeof IssueOfChatSchema>;

/** A goal an agent keeps by itself (`/goal`), cut to what a line shows. `used` and `cap` are tokens; no `cap`: none was set. */
export const OwnGoalSchema = z.object({ text: z.string(), stands: StandsSchema, reason: z.string().optional(), used: z.number().optional(), cap: z.number().optional() });
export type OwnGoal = z.infer<typeof OwnGoalSchema>;

/** What a list shows of a chat. */
export const ChatLineSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  adapter: z.string(),
  options: AgentOptionsSchema,
  /** `resting`: nothing runs. `lost`: its runner went away in a turn. */
  state: z.enum(['resting', 'working', 'asking', 'lost']),
  /** The process of its agent is there and takes the next message. Left out: one has to start first. */
  isUp: z.literal(true).optional(),
  /** Its agent has been given a message and has not begun: where its process is not there, that takes seconds. Not while the message still waits, such as for credits. */
  isBeginning: z.literal(true).optional(),
  /** The helper's or goal's chat this one belongs to. */
  parentChatId: z.string().nullable(),
  doing: DoingSchema.nullable(),
  /** Its answer is being written; an act that runs meanwhile stands in `doing`. */
  writing: z.boolean().optional(),
  /** Since when it asks, or has worked: moved on by the time nobody worked in its turn. */
  since: z.number().nullable(),
  background: z.array(BackgroundItemSchema),
  /** Until when the provider's prompt cache is warm, null when it is cold or unknown. */
  warmUntil: z.number().nullable(),
  context: z.object({ used: z.number(), size: z.number() }).nullable(),
  /** Messages that wait their turn, and whether Stop holds them. */
  queue: z.array(OutgoingSchema),
  queueHeld: z.boolean(),
  /** Those of the queue that went into the turn that runs, by their ids: the agent has them, and nothing shows that it read them. Left out: none. */
  given: z.array(z.string()).optional(),
  draft: z.object({ text: z.string(), files: z.array(AttachmentSchema), at: z.number() }).nullable(),
  unread: z.boolean(),
  pinned: z.boolean(),
  sleepsUntil: z.number().nullable(),
  archivedAt: z.number().nullable(),
  folder: z.string(),
  branch: z.string().nullable(),
  /** For one with a folder of its own: the branch that was cut from. */
  cutFrom: z.string().nullable().optional(),
  cursor: CursorSchema,
  /** Something of it cannot be written down, so it stands still and is tried again. `isFull`: the disk is. Only there while it is so. */
  stuck: z.object({ isFull: z.boolean(), text: z.string() }).optional(),
  createdAt: z.number(),
  changedAt: z.number(),
  /** Only of a chat that an agent, or a goal's button, began beside `parentChatId`. What it needs of the person stands with its parent and its goal too. */
  helper: HelperLineSchema.optional(),
  /** What the person may want to write next, by its agent. Gone with the next turn. */
  suggested: z.string().optional(),
  /** Of a branch: the chat it came from, and the last row they share. Left out once that chat is gone. */
  cameFrom: z.object({ chatId: z.string(), title: z.string(), itemId: z.string().nullable() }).optional(),
  /** It only answers a question beside another chat. */
  isBeside: z.boolean().optional(),
  /** Those its agent may work in beside `folder`. Left out: none. */
  folders: z.array(z.string()).optional(),
  /** Begun with the same words as others that have this too, to be laid side by side. */
  compared: z.string().nullable().optional(),
  /** The person does not want it folded before its cache goes cold (`SettingValues.foldEarly`). */
  keepsWhole: z.boolean().optional(),
  /** How it stands at rest, in a few words of its agent. Gone with the next turn. */
  note: z.string().nullable().optional(),
  /** Its own folder went with a merge, and with it what its agent had read there: the next turn begins without. Only there until then. */
  leftFolder: z.boolean().optional(),
  /** Work its agent proposes for chats of their own, until the person takes it up or drops it. */
  proposed: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
  /** It went back, and `back-undo` can take that back: only there until something new is said. `turns` left the talk, none when only files went; `files`: some were put back. */
  wentBack: z.object({ at: z.number(), turns: z.number().int(), files: z.boolean() }).optional(),
  /** Begun from it, or tied to it by hand. */
  issue: IssueOfChatSchema.optional(),
  /** It rings nowhere, and neither do its helpers and goals. What is new in it, and what it asks, stands in the list as ever. */
  muted: z.literal(true).optional(),
  /** Its agent's own program is to run in a terminal beside it: the shell with its `chatId`, as soon as the turn is over that ran when it was asked for. */
  inTerminal: z.literal(true).optional(),
  /** The goal its agent keeps by itself. The app proves and lands nothing of it. Left out: none. */
  ownGoal: OwnGoalSchema.optional(),
  /** When it goes on by itself, because the limit of the plan that stopped it is over then. Left out: it does not. */
  goesOnAt: z.number().optional(),
});
export type ChatLine= z.infer<typeof ChatLineSchema>;

export const ProjectLineSchema = z.object({
  id: z.string(), name: z.string(), path: z.string(), missing: z.boolean(),
  /** One emoji the person chose for it. */
  sign: z.string().optional(),
  /** The icon found in its folder, by its path from there (`GET /api/projects/:id/files/bytes`). `version` is another one when the file has changed. */
  icon: z.object({ path: z.string(), version: z.string() }).optional(),
  /** Where it stands when the person has put the projects in an order of their own, from 0; those without one come after. */
  place: z.number().int().optional(),
});
export type ProjectLine = z.infer<typeof ProjectLineSchema>;

/** What the person saw going back do to the files: the `token` of that list, and the files they said yes to of those it asks about. */
const AgreedSchema = z.object({ token: z.string(), also: z.array(z.string()).optional() });

/** Everything a person can do over the live line. New ones are added at the end; none changes its meaning. */
export const ActionSchema = z.discriminatedUnion('type', [
  typed('chat-begin', { chatId: z.string(), projectId: z.string(), adapter: z.string(), options: AgentOptionsSchema, message: OutgoingSchema, ownFolder: z.boolean(),
    /** The branch its own folder is cut from, by its full name, or a pull request as `refs/pull/12/head`; without it the commit the project is at. */
    from: z.string().regex(/^refs\/(?:(?:heads|remotes)\/.|pull\/\d{1,10}\/head$)/).max(500).optional(),
    /** A worktree of the project that is there already, in the place of a new one. */
    folder: z.string().max(4096).optional(),
    /** Beside the folder it works in: others its agent may work in too, by their whole paths. */
    folders: z.array(z.string().min(1).max(4096)).max(20).optional(),
    /** The same words went to other models too: all chats of one such round have the same `id`, and `name` says which this one is. */
    compared: z.object({ id: z.string().regex(/^[a-z0-9]{12}$/), name: z.string().trim().min(1).max(60) }).optional(),
    /** How much checking its goals get; left out: as much as its project's. */
    level: LevelSchema.exclude(['own']).optional(),
    /** In its place the id of one of the person's own workflows, or a whole one that is for this chat alone. */
    workflow: z.union([z.string().max(40), WorkflowSchema]).optional(),
    /** Its message is a goal, and stands under the same id. A chat to which nothing is added goes up to the first level that asks for tests. */
    goal: z.literal(true).optional() }),
  /** `goal`: as in `chat-begin`. Refused while the agent works, and while the chat has a goal that is not over. */
  typed('send', { chatId: z.string(), message: OutgoingSchema, goal: z.literal(true).optional(),
    /** Beside `goal`, never with it: the message begins the next round of this goal, which is done. `round`: the one the person had before them. */
    again: z.object({ goalId: z.string(), round: z.number().int() }).optional(),
    /** One more question to a chat that was begun to ask beside another one: it stays one. */
    beside: z.literal(true).optional() }),
  /** `now`: read at once, also one that was steered before, where the agent can (`abilities.now`). */
  typed('steer', { chatId: z.string(), message: OutgoingSchema, now: z.literal(true).optional() }),
  /** `since`: that of the chat as the person saw it. Refused when what ran then is over: it would stop something else. */
  typed('stop', { chatId: z.string(), since: z.number().optional() }),
  typed('stop-background', { chatId: z.string(), backgroundId: z.string() }),
  typed('answer', { chatId: z.string(), askId: z.string(), answer: AnswerSchema }),
  typed('change', { chatId: z.string(), options: AgentOptionsSchema.partial() }),
  typed('fold', { chatId: z.string() }),
  typed('queue-change', { chatId: z.string(), messageId: z.string(), text: z.string() }),
  /** `held`: somebody begins to change it on this page (`by`), or is still at it, which the page says again and again. Else they have left it as it was. */
  typed('queue-hold', { chatId: z.string(), messageId: z.string(), by: z.string().min(1).max(100), held: z.boolean() }),
  typed('queue-move', { chatId: z.string(), messageId: z.string(), to: z.number().int().nonnegative() }),
  typed('queue-take-back', { chatId: z.string(), messageId: z.string() }),
  typed('queue-go-on', { chatId: z.string() }),
  /**
   * `by`: the page that wrote it. `over`: the time of the draft it was written over, null where there was none. `age`: how many milliseconds ago.
   * Without them it takes the place of whatever is there; with them an older one is put aside, and refused as `older-draft`.
   */
  typed('draft', { chatId: z.string(), text: z.string(), files: z.array(AttachmentSchema), by: z.string().min(1).max(100).optional(), over: z.number().nullable().optional(), age: z.number().nonnegative().optional() }),
  typed('name', { chatId: z.string(), title: z.string() }),
  typed('seen', { chatId: z.string() }),
  typed('pin', { chatId: z.string(), pinned: z.boolean() }),
  typed('sleep', { chatId: z.string(), until: z.number().nullable() }),
  typed('archive', { chatId: z.string(), archived: z.boolean() }),
  /**
   * Back to before this message, with the files if `files`. For that the person has to have seen what it does to them (`GET /api/chats/<id>/undo/
   * <message>`): `agreed` has the `token` of that answer, and of the files it asks about those they said yes to. `seen`: the `changedAt` of the chat
   * as they saw it. Refused when a turn has come since, which would go too.
   */
  typed('go-back', { chatId: z.string(), itemId: z.string(), seen: z.number().optional(), files: z.boolean(), agreed: AgreedSchema.optional() }),
  /** `beside`: only to ask something. It is not found with the other chats until the person opens it as one. */
  typed('branch', { chatId: z.string(), itemId: z.string().nullable(), newChatId: z.string(), /** In a folder of its own: with an `itemId` its files are as they were before that message, else as in the last commit. Its agent begins anew there, with what was said. */ ownFolder: z.literal(true).optional(), beside: z.boolean().optional() }),
  /** A chat that was begun in the agent's own program (`GET /api/outside`) becomes the chat `chatId`. `anyway`: although it may still be open there. */
  typed('take-over', { adapter: z.string(), id: z.string(), chatId: z.string(), projectId: z.string(), options: AgentOptionsSchema, anyway: z.boolean().optional() }),
  /** For good, with the chats that were begun for it and the goals it led. Only one that was put away. */
  typed('delete', { chatId: z.string() }),
  /** What is done with a goal names what the person had before them: the question, or the round. Refused when there is something else by now. */
  typed('goal-answer', { goalId: z.string(), questionId: z.string(), text: z.string() }),
  typed('goal-send-back', { goalId: z.string(), round: z.number().int(), text: z.string() }),
  typed('goal-check', { goalId: z.string(), round: z.number().int(), kind: z.enum(['read', 'tried']) }),
  /** `seen`: that of `lands` as the person saw it, '' where there was none. `also`: files of `apart` that go along, each as it was seen. `bring`: those of `ignored` go into the project's folder. */
  typed('goal-land', { goalId: z.string(), seen: z.string(), also: z.array(z.object({ path: z.string(), mark: z.string() })).optional(), bring: z.boolean().optional(),
    /** What the commit says, where the person changed it (`Goal.message`). */
    commitMessage: z.string().trim().min(1).max(20_000).optional(),
    /** Who commits, this once; left out: as the project has it. */
    commits: CommitterSchema.optional() }),
  typed('goal-drop', { goalId: z.string(), round: z.number().int().optional() }),
  /** Over as it is, without a landing. */
  typed('goal-end', { goalId: z.string(), round: z.number().int() }),
  /** Null: as soon as its turn comes. */
  typed('queue-later', { chatId: z.string(), messageId: z.string(), later: OutgoingSchema.shape.later.unwrap().nullable() }),
  /** Into the message before it, with its files. */
  typed('queue-join', { chatId: z.string(), messageId: z.string() }),
  /** Two of one: the first keeps the files and its place, the second (`newId`) stands right after it and waits for the same moment. */
  typed('queue-split', { chatId: z.string(), messageId: z.string(), texts: z.tuple([z.string(), z.string()]), newId: z.string() }),
  /** Takes back what the answer to this question allowed or forbade from then on. */
  typed('rule-undo', { chatId: z.string(), askId: z.string() }),
  /** Another agent goes on in this chat, with these options. It is told what was said; the one before keeps its session, and takes it up when it comes back. Refused in a turn. */
  typed('change-agent', { chatId: z.string(), adapter: z.string(), options: AgentOptionsSchema }),
  /** The person wants to come back to it: it counts as unread again. */
  typed('unseen', { chatId: z.string() }),
  /** From its next message on its agent may work in these folders too, and in no others beside its own. */
  typed('folders', { chatId: z.string(), folders: z.array(z.string().min(1).max(4096)).max(20) }),
  /** Into another project. Its agent begins anew there, with what was said. */
  typed('move', { chatId: z.string(), projectId: z.string() }),
  /** A new session of the agent goes on in this chat, with what the old one writes down for it first. */
  typed('fresh', { chatId: z.string() }),
  /** The agent forgets the whole chat, at once and without a summary; what was said stays to be read. */
  typed('clear', { chatId: z.string() }),
  /** Brings what a chat made in a folder of its own home, though no goal was opened for it (`GET /api/chats/:id/home`): it becomes the goal `goalId`, and that one lands. */
  typed('goal-home', { goalId: z.string(), chatId: z.string(), how: LandingSchema.shape.how, seen: z.string(), commits: CommitterSchema.optional() }),
  /** Whether this chat may be folded before its cache goes cold; that all may is a setting. */
  typed('fold-early', { chatId: z.string(), on: z.boolean() }),
  /** Several that are ready, one after the other, each as it was seen (`goal-land`). One that is not so any more is left out and named in the answer; the others land. */
  typed('goals-land', { goals: z.array(z.object({ goalId: z.string(), seen: z.string() })).min(2).max(50) }),
  /** It waits to land, or would land without a press: not now. It stays ready. */
  typed('goal-not-yet', { goalId: z.string() }),
  /** Undoes what it landed, by a new commit. `seen`: that of `takesBack`. Then `goal-send-back` works on it again, in a folder of its own. */
  typed('goal-take-back', { goalId: z.string(), seen: z.string() }),
  /** The person has seen that it landed without them (`landedAlone`). */
  typed('goal-seen', { goalId: z.string() }),
  /** This question of a goal waits for the person, however long that takes. */
  typed('goal-wait', { goalId: z.string(), questionId: z.string() }),
  /** Another answer to something of `Goal.decided`. */
  typed('goal-decide-anew', { goalId: z.string(), decidedId: z.string(), text: z.string().trim().min(1).max(20_000) }),
  ...surfaceActions,
  /** The files as they were before this message; the talk stays. `agreed` as in `go-back`. */
  typed('files-back', { chatId: z.string(), itemId: z.string(), agreed: AgreedSchema }),
  /** Takes back the last going back, while nothing new was said: `at` is that of `wentBack`. `files`: they come back too, as `GET /api/chats/<id>/undone` showed it. */
  typed('back-undo', { chatId: z.string(), at: z.number(), files: z.boolean(), agreed: AgreedSchema.optional() }),
  /** Ties the chat to an issue; null takes the link away. */
  typed('issue', { chatId: z.string(), issue: IssueOfChatSchema.nullable() }),
  typed('mute', { chatId: z.string(), muted: z.boolean() }),
  /** The agent's own program runs in a terminal beside the chat, on the same conversation (`abilities.sharesTerminal`), or no longer. A turn that runs comes to its end first. */
  typed('terminal', { chatId: z.string(), on: z.boolean() }),
  /** Once the limit of the plan that holds this chat is over, it goes on by itself, this once; or no longer. `goOnAfterLimit` of the settings says so for all. */
  typed('go-on-after-limit', { chatId: z.string(), on: z.boolean() }),
  /** The way the goals of this chat take from now on, a workflow or a level, also the one that is open. The person's own workflows stay as they are. */
  typed('workflow', { chatId: z.string(), workflow: z.union([LevelSchema.exclude(['own', 'plain']), WorkflowSchema]) }),
]);
export type Action = z.infer<typeof ActionSchema>;
export type ActionType = Action['type'];

/** What is asked for over HTTP and can change while somebody looks (`services.ts`). */
export const TopicSchema = z.enum(['projects', 'agents', 'settings', 'plan', 'rounds', 'outside', 'space', 'awake', 'machines', 'asides', 'people', 'credits', 'restart', 'tidied', 'troubles', 'rules', 'room', 'knocks', 'away']);
export type Topic = z.infer<typeof TopicSchema>;

/** Lists are told a part at a time, the last changed first. A place in one: behind it come those that were not told yet. */
export const SpotSchema = z.object({ at: z.number(), id: z.string() });
export type Spot = z.infer<typeof SpotSchema>;
/** `chats`: with a project only its own. `away`: archived chats. `goals`: those that are over; the others come at once. `surfaces`: all of them; else they come with their chats. */
export const ListPartSchema = z.object({ of: z.enum(['chats', 'away', 'goals', 'surfaces']), projectId: z.string().nullable() });
export type ListPart = z.infer<typeof ListPartSchema>;
/** How far a page has been told: `run` is one life of the core, `rev` counts what changed in it. */
export const StandSchema = z.object({ run: z.string(), rev: z.number().int() });
export type Stand = z.infer<typeof StandSchema>;

export const ErrorSchema = z.object({ code: z.string(), text: z.string() });

export const ClientFrameSchema = z.discriminatedUnion('type', [
  /** `known`: the last `stand` this page was told and still has the lists of. `opens`: it has room beside a chat for what a `show` names. */
  typed('hello', { token: z.string(), visible: z.boolean(), known: StandSchema.optional(), opens: z.boolean().optional() }),
  typed('visible', { visible: z.boolean(), chatId: z.string().nullable() }),
  typed('watch', { chatId: z.string(), after: CursorSchema.nullable() }),
  typed('unwatch', { chatId: z.string() }),
  typed('row', { chatId: z.string(), itemId: z.string() }),
  typed('do', { id: z.string(), action: ActionSchema }),
  typed('watch-surface', { surfaceId: z.string(), on: z.boolean() }),
  /** The folders and files this page looks at, always all of them; none ends it. With a chat: in the folder that chat works in. `.git`: the changes Git sees there. */
  typed('look', { projectId: z.string(), chatId: z.string().optional(), paths: z.array(z.string()).max(2000) }),
  /** What became of a `show`. */
  typed('shown', { id: z.string(), how: HowShownSchema }),
  /** More of a list, from behind this place; null: from its beginning. Answered with `lists` that say `older`. */
  typed('older', { ...ListPartSchema.shape, after: SpotSchema.nullable() }),
  /** These lines, whatever was told so far; what is not there comes back in `gone`. */
  typed('lines', { chats: z.array(z.string()).max(500), goals: z.array(z.string()).max(500), surfaces: z.array(z.string()).max(500).optional() }),
]);
export type ClientFrame = z.infer<typeof ClientFrameSchema>;

export const ServerFrameSchema = z.discriminatedUnion('type', [
  /**
   * The first one after `hello` holds what a list begins with (`whole`: forget what you had), or, for a page that says what it knows, what has changed
   * since. Later ones hold the lines that changed or were asked for.
   */
  typed('lists', {
    whole: z.boolean(),
    stand: StandSchema.optional(),
    /** With `whole`: behind this place there are older chats, null when these are all; archived ones and goals that are over are asked for. Left out: this is everything. */
    next: SpotSchema.nullable().optional(),
    /** The answer to `older`. */
    older: ListPartSchema.extend({ next: SpotSchema.nullable() }).optional(),
    projects: z.array(ProjectLineSchema),
    chats: z.array(ChatLineSchema),
    goals: z.array(GoalLineSchema),
    /** Left out when none changed. */
    surfaces: z.array(SurfaceLineSchema).optional(),
    gone: z.array(z.string()),
  }),
  /** `reset`: throw away what you have of this chat first; older rows are to be asked for, from the first of `items` on. Behind the last rows come the questions still open that are older than they. */
  typed('rows', { chatId: z.string(), cursor: CursorSchema, reset: z.boolean(), items: z.array(ItemSchema) }),
  /** Text that grows: fits only a row whose text is `at` characters long. Otherwise ask for the `row`. */
  typed('grow', { chatId: z.string(), itemId: z.string(), at: z.number().int(), add: z.string(), cursor: CursorSchema }),
  surfaceFrame,
  /** Some of what this page looks at is not as it was: other names in a folder, another text in a file. Read it again. */
  typed('files-changed', { projectId: z.string(), paths: z.array(z.string()) }),
  /** An agent wants the person to see this, beside the chat the page shows. `closed`: no longer, where this page opened it for an agent. Answered with `shown`. */
  typed('show', { id: z.string(), chatId: z.string(), what: ShowSchema, closed: z.boolean().optional() }),
  /** An answer of `GET /api/<topic>` is another one now: whoever shows it asks again. */
  typed('changed', { topics: z.array(TopicSchema) }),
  typed('did', { id: z.string(), error: ErrorSchema.optional() }),
  typed('bye', { error: ErrorSchema }),
]);
export type ServerFrame = z.infer<typeof ServerFrameSchema>;

/** `GET /api/chats/:id/items?before=<seq>&limit=60`, oldest first. Without `before` the last ones, and behind them the questions still open that are older. */
export const PageSchema = z.object({ items: z.array(ItemSchema), epoch: z.number().int(), more: z.boolean() });
export type Page = z.infer<typeof PageSchema>;
