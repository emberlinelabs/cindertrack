import { z } from 'zod';

import { ReadSoFarSchema } from './outside.ts';

import { ActSchema, ContextSchema, FileChangeSchema } from './events.ts';

/**
 * What was used, by turns that are over. `share` is of the plan's week, reckoned from tokens, no more than the provider's own meter bears out, and without what a key paid for; null: no plan we can reckon with. `price` is in US
 * dollars, as if it had been paid by key at list prices; null: nobody knows the price of any of it.
 */
export const SumSchema = z.object({
  turns: z.number(),
  /** Milliseconds in which an agent was at work. */
  time: z.number(),
  input: z.number(),
  cacheRead: z.number(),
  cacheWritten: z.number(),
  output: z.number(),
  share: z.number().nullable(),
  price: z.number().nullable(),
  /** Tokens that are in no price, because we do not know that of their model. */
  unpriced: z.number(),
  /** The part a key paid for, by the agent's own word: this is money. `price` null: that of one of its models is not known. Null: no key paid. */
  byKey: z.object({ turns: z.number(), tokens: z.number(), price: z.number().nullable() }).nullable(),
  /** Turns that found their context in the provider's cache, and those that came too late for it. */
  warm: z.number(),
  cold: z.number(),
  /** What the cold ones had to write once more, and what that cost beyond reading it. */
  lost: z.object({ tokens: z.number(), share: z.number().nullable(), price: z.number().nullable() }),
});
export type Sum = z.infer<typeof SumSchema>;

const dayText = z.string().regex(/^\d{4}-\d\d-\d\d$/, 'write a day like 2026-12-24');

/**
 * `GET /api/stats?from=2026-12-01&to=2026-12-24&project=&find=`: both days within; left out, the last 30 days. `find`: only the projects, models,
 * chats and goals with these words in their name; the sums stay those of all. `adapter`: what this agent used, alone.
 * With `meter` and `begins` it is the period of that meter which began about then (`PlanHistorySchema`), from minute to minute, in place of days. Nothing is told of the time before it
 * then, nor of caches: only days know them.
 */
export const StatsWishSchema = z.object({
  from: dayText.optional(), to: dayText.optional(), project: z.string().optional(), find: z.string().max(200).optional(), adapter: z.string().max(100).optional(), meter: z.string().max(200).optional(), begins: z.coerce.number().optional(),
});
export type StatsWish = z.infer<typeof StatsWishSchema>;

export const StatsSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Where the person's days begin and end. */
  zone: z.string(),
  total: SumSchema,
  /** What the person's own chats used, and what their helpers did. */
  own: SumSchema,
  helpers: SumSchema,
  /** Only days on which something was used. */
  /** `agents`: what each of them used on it, the most first. */
  days: z.array(SumSchema.extend({ day: z.string(), agents: z.array(z.object({ adapter: z.string(), tokens: z.number(), time: z.number(), price: z.number().nullable() })).optional() })),
  projects: z.array(SumSchema.extend({ projectId: z.string(), name: z.string() })),
  agents: z.array(SumSchema.extend({ adapter: z.string() })),
  models: z.array(SumSchema.extend({ adapter: z.string(), model: z.string() })),
  /** The 100 that used most. What helpers used is counted with the chat that called them; `helpers`: how many of them used something. `at`: when it was begun. */
  chats: z.array(SumSchema.extend({ chatId: z.string(), projectId: z.string(), title: z.string(), adapter: z.string(), model: z.string().optional(), at: z.number(), helpers: z.number() })),
  /** How many chats used something, also those that are not listed, and the one that was worked in for the longest time. */
  chatCount: z.number(),
  longest: z.object({ chatId: z.string(), title: z.string(), time: z.number() }).nullable(),
  /** What as many days right before these came to; null: nothing was used in them. */
  before: SumSchema.extend({ days: z.number(), chatCount: z.number() }).nullable(),
  /** The 100 that used most, with their helpers. */
  goals: z.array(SumSchema.extend({ goalId: z.string(), projectId: z.string(), title: z.string(), state: z.string() })),
  landed: z.object({
    rounds: z.number(),
    commits: z.number(),
    files: z.number(),
    added: z.number(),
    removed: z.number(),
    /** The last 100, newest first. */
    list: z.array(z.object({ goalId: z.string(), round: z.number(), day: z.string(), at: z.number(), commits: z.number(), files: z.number(), added: z.number(), removed: z.number() })),
  }),
  /** How far each provider says its week's meter rose in this time, and how much of that stands here: the rest was used outside, or cannot be counted. */
  meters: z.array(z.object({ adapter: z.string(), said: z.number(), reckoned: z.number() })),
  /**
   * When the week that runs now is used up, if it goes on as since it began. `endsAt` null, and why: it `lasts` until it begins anew; it is too
   * `early` or the last number too `old` to say; nothing is used (`unused`) or all of it (`full`); its end is not known (`no-end`).
   */
  pace: z.array(z.object({ adapter: z.string(), endsAt: z.number().nullable(), why: z.enum(['lasts', 'early', 'old', 'unused', 'full', 'no-end']).nullable() })),
  /**
   * Chats that came with their agent's session alone and that nobody has opened are counted bit by bit: so many of `all` are. `left`: not before somebody
   * opens them. Not there: there are none.
   */
  older: ReadSoFarSchema.optional(),
});
export type Stats = z.infer<typeof StatsSchema>;

/** `GET /api/stats/course`: where the week that runs now leads, for every provider that tells of it. `to`: its end. `ahead`: with so much used if it goes on so; null: too early to say, or nothing new was heard. */
export const CourseSchema = z.object({ meters: z.array(z.object({ adapter: z.string(), to: z.number(), ahead: z.object({ at: z.number(), share: z.number() }).nullable() })) });
export type Course = z.infer<typeof CourseSchema>;

/** `GET /api/stats/by-effort`, asked like `/api/stats`. `effort` null: that of the model itself. Read from the turns, so only when somebody looks; sleep counts as work here. */
export const ByEffortSchema = z.object({ efforts: z.array(SumSchema.extend({ adapter: z.string(), effort: z.string().nullable() })) });
export type ByEffort = z.infer<typeof ByEffortSchema>;

/**
 * `GET /api/stats/tools`, asked like `/api/stats`: how often agents used each kind of tool, the most first, on the last 14 days of that time. Read from the acts themselves, so only when
 * somebody looks.
 */
export const ToolsSchema = z.object({
  from: z.string(), to: z.string(),
  kinds: z.array(z.object({ kind: z.enum(ActSchema.options.map((one) => one.shape.kind.value) as [string, ...string[]]), count: z.number(), failed: z.number(), days: z.array(z.object({ day: z.string(), count: z.number() })) })),
});
export type Tools = z.infer<typeof ToolsSchema>;

/** `GET /api/stats/asked`, asked like `/api/stats`: what came before the person, and what it cost them. */
export const AskedSchema = z.object({
  count: z.number().int(),
  /** Milliseconds agents waited for an answer, without what the computer slept. */
  waited: z.number(),
  /** Questions for each goal that landed in this time; null while those are few. */
  perGoal: z.number().nullable(),
  /** The most frequent first. `what`: how the command begins, with nothing in it that may be secret, or the name of a tool; else empty, and `kind` says it. `rule`: one may be made of it. */
  most: z.array(z.object({
    what: z.string(), kind: z.enum(['run', 'read', 'change', 'search', 'fetch', 'helper', 'plan', 'other', 'question', 'form']), adapter: z.string(), projectId: z.string(),
    count: z.number().int(), last: z.number(), rule: z.boolean(),
  })),
});
export type Asked = z.infer<typeof AskedSchema>;

/** `GET /api/stats/activity?project=`: how long agents worked on each of the last 84 days, only those on which they did. `to`: today, where the person is. */
export const ActivitySchema = z.object({ from: z.string(), to: z.string(), days: z.array(z.object({ day: z.string(), time: z.number(), turns: z.number() })) });
export type Activity = z.infer<typeof ActivitySchema>;

/**
 * `GET /api/chats/:id/stats`: one chat from its beginning, with the helpers it called. The sums are those of `/api/stats`, with the turns that were
 * taken back (`takenBack` is the part of these), and with those that still run. The turns are those of now, oldest first. `helper`: the name of the chat a turn is of, where that is not the chat itself.
 */
export const ChatStatsSchema = z.object({
  chatId: z.string(), projectId: z.string(), title: z.string(), adapter: z.string(), model: z.string().nullable(), at: z.number(),
  total: SumSchema, own: SumSchema, helpers: SumSchema, takenBack: z.object({ turns: z.number(), tokens: z.number() }),
  turns: z.array(z.object({
    id: z.string(), chatId: z.string(), helper: z.string().nullable(), asked: z.string().nullable(), byApp: z.boolean().optional(), at: z.number(), how: z.enum(['running', 'done', 'stopped', 'failed', 'lost']),
    adapter: z.string(), model: z.string().nullable(), effort: z.string().nullable(), time: z.number(), output: z.number(), tokens: z.number(), share: z.number().nullable(), price: z.number().nullable(), byKey: z.boolean(),
    /** When it was over; null: it runs. */
    to: z.number().nullable().optional(),
    /** So many tokens were in the context after it; left out: nobody knows. */
    context: z.number().optional(),
  })),
  /** What is in the context of the chat now, and when it was compacted or begun anew; null: its agent does not say. */
  context: ContextSchema.nullable().default(null),
  folds: z.array(z.object({ at: z.number(), reason: z.enum(['person', 'full', 'early', 'fresh', 'cleared']) })).default([]),
});
export type ChatStats = z.infer<typeof ChatStatsSchema>;

/**
 * `GET /api/chats/:id/turns`: what each turn of a chat was asked for and did to files, oldest first. `itemId`: the message that began it; null: none did. `changes`: every change
 * its agent made, in order, without the lines themselves; `counts`: what was left of them in the folder, as the turn keeps it.
 */
export const TurnsSchema = z.object({
  turns: z.array(z.object({
    id: z.string(), itemId: z.string().nullable(), asked: z.string().nullable(), byApp: z.boolean().optional(), at: z.number(), to: z.number().nullable(), how: z.enum(['running', 'done', 'stopped', 'failed', 'lost']),
    changes: z.array(FileChangeSchema.omit({ diff: true })),
    counts: z.array(z.object({ path: z.string(), added: z.number().nullable(), removed: z.number().nullable(), how: z.enum(['new', 'edit', 'delete', 'move']).optional() })).optional(),
  })),
});
export type Turns = z.infer<typeof TurnsSchema>;

/** `POST /api/stats/zone`: from now on a day is one there. Days that are over stay as they were. */
export const ZoneWishSchema = z.object({ zone: z.string().max(100) });

const FlowActSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  turnId: z.string().nullable(),
  /** The `helper` act it belongs to: the agent's own helper did it. */
  parent: z.string().nullable(),
  kind: z.enum(ActSchema.options.map((one) => one.shape.kind.value) as [string, ...string[]]),
  text: z.string(),
  /** The files of a change of more than one; `text` names the first. */
  files: z.array(z.string()).optional(),
  /** That of a helper, where its agent says it. */
  model: z.string().optional(),
  /** Lines of a change, where its agent counts them. */
  added: z.number().optional(),
  removed: z.number().optional(),
  state: z.enum(['running', 'ok', 'failed', 'refused', 'lost']),
  from: z.number(),
  to: z.number().nullable(),
});
export type FlowAct = z.infer<typeof FlowActSchema>;
/** `by`: who answered; null: nobody yet. `allows`: the answer to a permission or a plan. `said`: that to a question, in one line, and never a secret one. */
const FlowAskSchema = z.object({
  id: z.string(), chatId: z.string(), kind: z.string(), from: z.number(), to: z.number().nullable(), by: z.enum(['person', 'agent', 'app']).nullable(), allows: z.boolean().optional(), said: z.string().optional(),
});
export type FlowAsk = z.infer<typeof FlowAskSchema>;

/** `byKey`: a key paid for some of it, so `price` is money. */
const usedBy = { tokens: z.number(), share: z.number().nullable(), price: z.number().nullable(), byKey: z.boolean() };

/**
 * `GET /api/chats/:id/flow`: a chat and all that helped it on one line of time, in milliseconds since 1970. `to` null: it goes on. Tokens are told by turn, so an act
 * has none. Turns that were taken back are not in it, though they were paid for and stand in `/api/stats`.
 * `GET /api/goals/:id/flow`: the same over the chats of its makers, readers and breakers, each turn that touches the time the goal was open.
 * `?after=` with the last `next`: of the acts only those that changed since.
 */
export const FlowSchema = z.object({
  /** When the core looked. */
  at: z.number(),
  /** First those it was asked about, then those that helped them. `role`: what the chat did for the goal. `said`: how its last answer began. */
  chats: z.array(z.object({ chatId: z.string(), parentChatId: z.string().nullable(), title: z.string(), adapter: z.string(), model: z.string().nullable(), role: z.enum(['maker', 'reader', 'breaker']).nullable(), from: z.number(), said: z.string().nullable() })),
  /** Of all of them. `asked`: the first line of what a person wrote, or, with `byApp`, what the app told its agent (`orders.ts`); null: nobody did, the agent woke by itself. */
  turns: z.array(z.object({ id: z.string(), chatId: z.string(), asked: z.string().nullable(), byApp: z.boolean().optional(), from: z.number(), to: z.number().nullable(), how: z.enum(['running', 'done', 'stopped', 'failed', 'lost']), model: z.string().nullable(), /** When the computer slept meanwhile. */ slept: z.array(z.object({ from: z.number(), to: z.number() })).optional(), ...usedBy })),
  /** The last 10,000. */
  acts: z.array(FlowActSchema),
  /** When an agent waited for somebody. */
  asks: z.array(FlowAskSchema),
  /** These acts are all; else they are to be laid over those of before. */
  whole: z.boolean(),
  /** Null: there are too many chats to say it. */
  next: z.string().nullable(),
});
export type Flow = z.infer<typeof FlowSchema>;

/**
 * `GET /api/stats/efforts?adapter=&model=&model=`: what a turn of the person's took with each effort, in the middle of all; `model` by any of its names, left out: the
 * agent's own choice. Only efforts with at least ten turns. `effort` null: that of the model itself. `share` and `price` as in `Sum`.
 */
export const EffortsWishSchema = z.object({ adapter: z.string().max(100), models: z.array(z.string().max(200)).max(5) });
export const EffortsSchema = z.object({ efforts: z.array(z.object({ effort: z.string().nullable(), turns: z.number(), tokens: z.number(), share: z.number().nullable(), price: z.number().nullable() })) });
export type Efforts = z.infer<typeof EffortsSchema>;

/**
 * `GET /api/away`: what became of the chats and goals while nobody was at any screen, for an hour or longer, until somebody has seen it; null: nothing. Those that
 * ask or failed first. `said`: what is asked, why it failed, or how the answer began. `landed`: its changes came home. `time`: so long nobody was there
 * between `from` and `to`, which may hold several absences.
 */
export const AwaySchema = z.object({
  from: z.number(), to: z.number(), time: z.number(),
  lines: z.array(z.object({
    is: z.enum(['asks', 'failed', 'ready', 'stopped', 'landed', 'done']), chatId: z.string(), goalId: z.string().nullable(), adapter: z.string(), title: z.string(), at: z.number(), said: z.string().nullable(),
    files: z.number().optional(), added: z.number().optional(), removed: z.number().optional(),
  })),
}).nullable();
export type Away = NonNullable<z.infer<typeof AwaySchema>>;
/** `POST /api/away`: the absences up to then were seen. Answers like `GET`. */
export const AwaySeenSchema = z.object({ to: z.number() });
