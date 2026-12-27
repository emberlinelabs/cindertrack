import { z } from 'zod';
import { hides } from './agent-files.ts';
import { SideSchema } from './begins-as.ts';

/** What stands in an agent's own settings, and what its own commands say; `/api/agent-files/…`. */

const project = z.string().nullable().default(null);

/** `GET habits?agent=&project=&names=no`: settings of an agent's own, in its own file. Null: it has no such thing, or we do not know where. `names=no` leaves out what only its program knows. */
export const HabitsSchema = z.object({
  habits: z.object({
    file: z.string(),
    /** `now` null: the agent's own choice, as below. `ofProject`: the project that was asked about sets its own, and that counts there. */
    style: z.object({ now: z.string().nullable(), names: z.array(z.string()), ofProject: z.string().optional() }).nullable(),
    sandbox: z.boolean().nullable(),
    foldAt: z.object({ now: z.number().nullable(), least: z.number() }).nullable(),
    /** The first that can be had takes over. */
    reserve: z.array(z.string()).nullable(),
    /** `auto`: a command in the sandbox needs no yes. `excluded`: patterns of commands that run outside of it. */
    sandboxMore: z.object({ auto: z.boolean(), excluded: z.array(z.string()) }).nullable().default(null),
    summary: z.object({ now: z.string().nullable(), names: z.array(z.string()) }).nullable().default(null),
    codeMode: z.boolean().nullable().default(null),
  }).nullable(),
  /** It has a command that looks over its installation. */
  checkup: z.boolean().default(false),
  /** It has commands for work at its maker. */
  cloud: z.boolean().default(false),
});
export type Habits = NonNullable<z.infer<typeof HabitsSchema>['habits']>;
/** Claude takes no more. */
export const mostReserves = 3;
/** `POST habits`: only what is named is changed. */
export const HabitWishSchema = z.object({
  project: z.null(),
  agent: z.string().max(100),
  set: z.strictObject({ style: z.string().min(1).max(200).nullable(), sandbox: z.boolean(), foldAt: z.number().int().positive().max(10_000_000).nullable(), reserve: z.array(z.string().min(1).max(200)).max(mostReserves),
    auto: z.boolean(), excluded: z.array(z.string().trim().min(1).max(1000).refine((text) => !hides.test(text))).max(200), summary: z.string().min(1).max(50).nullable(), codeMode: z.boolean() }).partial(),
});

const cloudId = z.string().trim().regex(/^[A-Za-z0-9][\w.:/-]{0,199}$/);
/** `POST cloud`: one of the agent's own commands for work at its maker. Answers `{ text }`, what it printed; `apply` needs a project. */
export const CloudWishSchema = z.object({
  project, agent: z.string().max(100),
  act: z.discriminatedUnion('do', [
    z.object({ do: z.literal('list') }),
    z.object({ do: z.literal('begin'), environment: cloudId, branch: cloudId.nullable(), task: z.string().trim().min(1).max(20_000) }),
    z.object({ do: z.enum(['diff', 'apply']), id: cloudId }),
  ]),
});

/** `POST checkup`: runs the agent's own look over itself, in the folder of the project. Answers `{ text }`. */
export const CheckupWishSchema = z.object({ project, agent: z.string().max(100) });
export const CheckupSchema = z.object({ text: z.string() });

/** In the order they are looked at. */
export const ruleEffects = ['deny', 'ask', 'allow'] as const;
const RuleEffectSchema = z.enum(ruleEffects);
export type RuleEffect = z.infer<typeof RuleEffectSchema>;
/** `GET rules?agent=`: permission rules in the agent's own files. */
export const OwnRulesSchema = z.object({
  places: z.array(z.object({
    side: SideSchema,
    /** Which of its files, from 0. */
    place: z.number(),
    file: z.string(),
    /** The last that fits counts. Otherwise what refuses goes first, then what asks. */
    isOrdered: z.boolean(),
    version: z.string(),
    /** `what`: the rule as the agent writes it, or with `on` its action and what that is done to. `effect` null: a row we do not know, whole. */
    rows: z.array(z.object({ effect: RuleEffectSchema.nullable(), what: z.string(), on: z.string().nullable() })),
    trouble: z.string().nullable(),
  })),
});
export type OwnRules = z.infer<typeof OwnRulesSchema>;
/** `POST rules`. Answers like `GET`. */
export const OwnRuleWishSchema = z.object({
  project, agent: z.string().max(100), side: SideSchema, place: z.int().min(0), version: z.string(),
  act: z.discriminatedUnion('do', [
    z.object({ do: z.literal('add'), rule: z.object({ effect: RuleEffectSchema, what: z.string().min(1).max(2000), on: z.string().max(2000).nullable() }) }),
    z.object({ do: z.literal('drop'), index: z.int().min(0) }),
    /** One place nearer to the beginning. */
    z.object({ do: z.literal('up'), index: z.int().min(0) }),
  ]),
});
