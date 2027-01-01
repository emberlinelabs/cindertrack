import { z } from 'zod';

import { AgentOptionsSchema } from './commands.ts';
import { kinded } from './tagged.ts';

/** Work that begins by itself, "a schedule". Everything here is asked for under `/api/rounds`; when an answer has changed, the topic is `rounds`. */

export const BeginsSchema = z.discriminatedUnion('kind', [
  /** Only by "run now". */
  kinded('hand', {}),
  /** `at` as the clock on the wall of `zone` shows it, such as `2026-12-30T09:00`. */
  kinded('once', { at: z.string() }),
  /** Five fields. Day of the month and weekday together: either is enough. */
  kinded('clock', { cron: z.string().max(200) }),
  /** A signed call to its own address. */
  kinded('call', {}),
  /** `checks`: a check of a pull request of the person fails. `review`: somebody asks them for one. */
  kinded('github', { what: z.enum(['checks', 'review']) }),
]);
export type Begins = z.infer<typeof BeginsSchema>;

export const OpensSchema = z.discriminatedUnion('kind', [
  kinded('new', {}),
  /** Goes on in the chat of the last time; without one it is a new chat. */
  kinded('same', {}),
  /** The next round of this goal, in a new chat unless `sameChat`. */
  kinded('goal', { goalId: z.string(), sameChat: z.boolean().default(false) }),
]);
export type Opens = z.infer<typeof OpensSchema>;

export const UntilSchema = z.discriminatedUnion('kind', [
  kinded('off', {}),
  /** Counted from when it was last switched on. */
  kinded('rounds', { count: z.number().int().min(1).max(100) }),
  /** Until a round of the goal shows a measure that meets its target. */
  kinded('measure', {}),
]);
export type Until = z.infer<typeof UntilSchema>;

const fields = {
  projectId: z.string(),
  name: z.string().trim().min(1).max(80),
  /** May be empty only for a goal, which has its wish. */
  prompt: z.string().max(100_000),
  adapter: z.string(),
  /** Null: as a new chat of this agent begins at that time. */
  options: AgentOptionsSchema.nullable(),
  begins: BeginsSchema,
  /** Such as `Asia/Ho_Chi_Minh`: that of the device it is made on. It stays when the person travels. */
  zone: z.string().max(100),
  opens: OpensSchema,
  /** A new worktree for each run, from the newest code of the branch the project is on. */
  ownFolder: z.boolean(),
  /** The agent may say nothing: then nobody is told, and the chat is put away. */
  quiet: z.boolean(),
  /** A command in the project's folder; the agent begins only when it ends with 0. */
  checkFirst: z.string().trim().min(1).max(2000).nullable(),
  /** How many minutes late it may still begin; null: a week, for `once` a day. */
  lateMinutes: z.union([z.literal(15), z.literal(60), z.literal(720), z.literal(1440), z.literal(10_080)]).nullable(),
  /** For each run, as a share of the plan's week. Null: the cap for goals of the project's settings where it opens rounds of a goal, else none. */
  cap: z.number().positive().max(1).nullable(),
  until: UntilSchema,
};

/** `POST /api/rounds`. Answers `{ schedule }`. */
export const ScheduleWishSchema = z.object({
  ...fields,
  options: fields.options.default(null),
  opens: fields.opens.default({ kind: 'new' }),
  ownFolder: fields.ownFolder.default(false),
  quiet: fields.quiet.default(false),
  checkFirst: fields.checkFirst.default(null),
  lateMinutes: fields.lateMinutes.default(null),
  cap: fields.cap.default(null),
  until: fields.until.default({ kind: 'off' }),
  isOn: z.boolean().default(false),
});
export type ScheduleWish = z.input<typeof ScheduleWishSchema>;

/** `POST /api/rounds/:id`: what is left out stays. Another time, or another zone, counts from now. Answers `{ schedule }`. */
export const ScheduleChangeSchema = z.object(fields).partial();
export type ScheduleChange = z.infer<typeof ScheduleChangeSchema>;

/** What came of a run, and why one did not begin: from `no-need` on. */
export const HowSchema = z.enum([
  'done',
  /** It had nothing to report. */
  'quiet',
  /** Its goal waits for an answer or a look. */
  'waits',
  'capped',
  /** By a person. */
  'stopped',
  /** Also when it could not begin; `note` says why. */
  'failed',
  /** `checkFirst` said no. */
  'no-need',
  /** The one before was still at work. */
  'busy',
  /** The goal of the one before waits for the person, or messages they stopped wait in its chat (`note`). */
  'asks',
  /** Later than allowed. */
  'missed',
  /** The limit of the plan ends too late. */
  'limit',
  /** The schedule was switched off before its turn came. */
  'paused',
  /** GitHub could not be asked. Said once, until it could. */
  'no-hub',
]);
export type How = z.infer<typeof HowSchema>;

const UsedSchema = z.object({
  /** Of the plan's week, from 0 to 1; null: its agent has no plan we can reckon with. */
  share: z.number().nullable(),
  /** What no plan covers. */
  tokens: z.number(),
});

export const RoundRunSchema = z.object({
  id: z.string(),
  why: z.enum(['time', 'hand', 'call', 'github']),
  /** The time it was for, or when it was asked for. */
  dueAt: z.number(),
  beganAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  /** `due`: waits for its turn. */
  state: z.enum(['due', 'checking', 'starting', 'running', 'over']),
  how: HowSchema.nullable(),
  /** In the words of whoever knows: the agent, Git, a command. */
  note: z.string().nullable(),
  /** The agent asks somebody something right now. */
  isAsking: z.boolean(),
  chatId: z.string().nullable(),
  goalId: z.string().nullable(),
  goalRound: z.number().int().nullable(),
  /** So many permissions were refused because nobody answered for an hour. */
  refused: z.number().int(),
  /** Whether the round of a goal changed a file; null: not known, or no goal. */
  changed: z.boolean().nullable(),
  /** The first line of its last words, without marks; null: it failed, had none, or is of before this was kept. */
  found: z.string().nullable(),
  /** What the round of a goal changed, at most 20 of them by name. Null as `changed`. */
  files: z.object({ count: z.number().int(), list: z.array(z.object({ path: z.string(), added: z.number(), removed: z.number() })) }).nullable(),
  used: UsedSchema,
  /** "Run again" makes sense: it failed or was passed over, and nothing it needs is gone. */
  again: z.boolean(),
});
export type RoundRun = z.infer<typeof RoundRunSchema>;

export const PausedSchema = z.object({
  /** `failed`: three in a row. `no-change`: two rounds in a row changed nothing; switching it on again is the yes. `reached`: the measure. `no-goal`: it was dropped. */
  why: z.enum(['person', 'failed', 'no-change', 'rounds-over', 'reached', 'no-goal']),
  at: z.number(),
});

export const ScheduleSchema = z.object({
  ...fields,
  id: z.string(),
  isOn: z.boolean(),
  /** Null while it is on, and for one that was never switched on. */
  paused: PausedSchema.nullable(),
  /** Its date has passed. */
  isOver: z.boolean(),
  /** The next three times. */
  next: z.array(z.number()),
  running: RoundRunSchema.nullable(),
  /** The last that is over. */
  last: RoundRunSchema.nullable(),
  /** All that were begun, and what they cost together. */
  runs: z.number().int(),
  used: UsedSchema,
  /** Why GitHub cannot be asked now. */
  trouble: z.string().nullable(),
  /** Calls that were refused in the last 7 days. */
  refusedCalls: z.array(z.object({ why: z.enum(['key', 'time', 'paused']), count: z.number().int() })),
  /** An agent wants it so and a person has to agree. `change` null: all of it is new, and it does nothing until then. */
  proposal: z.object({ chatId: z.string(), at: z.number(), change: ScheduleChangeSchema.nullable() }).nullable(),
  createdAt: z.number(),
  changedAt: z.number(),
});
export type Schedule = z.infer<typeof ScheduleSchema>;

/** `GET /api/rounds?project=`: what comes next first, then what is off. */
export const SchedulesSchema = z.object({ schedules: z.array(ScheduleSchema) });

/** `GET /api/rounds/:id/runs`: the last 200, newest first. */
export const RoundRunsSchema = z.object({ runs: z.array(RoundRunSchema) });

/** `POST /api/rounds/times`: whether this can be, before it is saved, and the next three times. Refused in words where it cannot. */
export const TimesWishSchema = z.object({ begins: BeginsSchema, zone: z.string().max(100) });
export const TimesSchema = z.object({ next: z.array(z.number()) });

/** `POST /api/rounds/:id/switch` and `POST /api/rounds/:id/proposal`, both answered with `{ schedule }`; a proposal that was refused may leave none. */
export const SwitchWishSchema = z.object({ isOn: z.boolean() });
/** `at` is that of the proposal the person read; left out by a page older than this. */
export const ProposalWishSchema = z.object({ agreed: z.boolean(), at: z.number().optional() });

/**
 * `GET /api/rounds/:id/key`, only for one that is called; `POST` makes a new key, and the old one ends at once.
 * `POST /api/rounds/:id/run` is "run now", `DELETE /api/rounds/:id` takes it away and leaves its chats.
 */
export const KeySchema = z.object({ address: z.string(), key: z.string(), example: z.string() });
