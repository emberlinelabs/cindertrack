import { z } from 'zod';

import { targetOf } from './measured.ts';
import { kinded } from './tagged.ts';

/** A way of checking that the person laid together: what has to be shown before a goal is ready, in this order, and how it lands. */

const id = z.string().regex(/^[\w-]{1,40}$/);
const command = z.string().trim().min(1).max(2000);

/** When a branch goes a way. The core decides it from what it knows itself; what it cannot tell counts as so. */
export const ConditionSchema = z.discriminatedUnion('kind', [
  /** More lines or more files than this. */
  kinded('large', { lines: z.number().int().min(0).max(1_000_000), files: z.number().int().min(0).max(100_000) }),
  /** Signing in, migrations, or what builds and ships. */
  kinded('risky', {}),
  kinded('large-or-risky', { lines: z.number().int().min(0).max(1_000_000), files: z.number().int().min(0).max(100_000) }),
  /** Files as `Alone.never` names them: `web/**`, `package.json`. */
  kinded('files', { files: z.array(z.string().trim().min(1).max(300)).min(1).max(100) }),
  /** A check of this goal has failed before. */
  kinded('failed', {}),
  /** This command ends with 0. */
  kinded('command', { command }),
]);
export type Condition = z.infer<typeof ConditionSchema>;

const failing = {
  /** `back`: to its agent, `times` times, and then the person is asked. `on`: that it was tried is enough. `ask`: the person is asked at once. */
  fails: z.enum(['back', 'on', 'ask']).default('back'),
  times: z.number().int().min(1).max(20).default(3),
};
const RunSchema = kinded('run', { id, /** Null: the tests of the project. */ command: command.nullable(), ...failing });
const MeasureSchema = kinded('measure', { id, command, target: z.string().trim().max(200).refine((text) => typeof targetOf(text) === 'object', 'no target, such as "< 500 ms"'), ...failing });
/** An agent as the person chose it for a step. `model` and `effort` null: what it takes by itself. */
export const StepAgentSchema = z.object({ adapter: z.string().min(1).max(80), model: z.string().min(1).max(200).nullable(), effort: z.string().min(1).max(40).nullable() });
export type StepAgent = z.infer<typeof StepAgentSchema>;
/** One who writes the code: its model is always the person's choice. */
const BuilderSchema = StepAgentSchema.extend({ model: z.string().min(1).max(200) });
export type Builder = z.infer<typeof BuilderSchema>;
/** Each of them uses the plan for the same words. */
export const mostAgents = 5;
const CheckSchema = kinded('check', {
  id,
  does: z.enum(['read', 'try']),
  /** The name a preset is called by (`Preset.slug`); null: any other agent. */
  who: z.string().min(1).max(80).nullable(),
  /** These in the place of `who`, and each of them has to show it. Left out: `who` says it. */
  agents: z.array(StepAgentSchema).min(1).max(mostAgents).optional(),
  /** Skills and tools it is told to use, beside all it has. That it did cannot be known. */
  uses: z.array(z.string().trim().min(1).max(100)).max(20),
  /** For `try`: that nothing was wrong counts only with pictures of it. They cost tokens, so only the person's own word asks for them. */
  pictures: z.boolean().optional(),
  ...failing,
});
const AskSchema = kinded('ask', { id, question: z.string().trim().min(1).max(500) });
/** `how` null: as the project has it. `alone`: a merge without a press, under the guards of `Alone`. */
const LandSchema = kinded('land', { id, how: z.enum(['alone', 'merge', 'merge-push', 'pull-request']).nullable() });

/** Whether this check is a trial that has to show pictures. */
export const showsPictures = (check: Check): boolean => check.kind === 'check' && check.does === 'try' && check.pictures === true;

export type Check = z.infer<typeof RunSchema> | z.infer<typeof MeasureSchema> | z.infer<typeof CheckSchema> | z.infer<typeof AskSchema>;
export type Land = z.infer<typeof LandSchema>;
/** `when` null: otherwise. */
export interface Case { id: string; when: Condition | null; steps: Step[] }
export interface Branch { kind: 'branch'; id: string; cases: Case[] }
export type Step = Check | Land | Branch;

const CaseSchema: z.ZodType<Case> = z.object({ id, when: ConditionSchema.nullable(), get steps() { return z.array(StepSchema).max(mostSteps); } });
export const StepSchema: z.ZodType<Step> = z.lazy(() =>
  z.discriminatedUnion('kind', [RunSchema, MeasureSchema, CheckSchema, AskSchema, LandSchema, kinded('branch', { id, cases: z.array(CaseSchema).min(2).max(4) })]));

/** So many branches lie within each other. */
export const mostDeep = 2;
export const mostWorkflows = 30;
/** In one list: the main one, or one way of a branch. */
export const mostSteps = 20;

/** Whether nothing goes on behind these steps: they land, or each of their ways does. */
export function ends(steps: Step[]): boolean {
  const last = steps.at(-1);
  return last?.kind === 'land' || (last?.kind === 'branch' && last.cases.every((one) => ends(one.steps)));
}

/** All steps, those within a branch behind it. */
export const allSteps = (steps: Step[]): Step[] => steps.flatMap((step) => (step.kind === 'branch' ? [step, ...step.cases.flatMap((one) => allSteps(one.steps))] : [step]));

/** What makes no sense however it is read; null: nothing. */
function fault(steps: Step[], depth = 0): string | null {
  for (const [at, step] of steps.entries()) {
    if (step.kind === 'land' && at < steps.length - 1) return 'nothing comes after a landing';
    if (step.kind !== 'branch') continue;
    if (depth >= mostDeep) return `branches lie at most ${mostDeep} deep`;
    if (step.cases.some(({ when }, index) => (when === null) !== (index === step.cases.length - 1))) return 'the last way of a branch, and only that, has no condition';
    const inside = step.cases.map((one) => fault(one.steps, depth + 1)).find(Boolean);
    if (inside) return inside;
  }
  return null;
}

export const WorkflowSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  /** Skills and tools whoever works is told to use, beside all it has. */
  uses: z.array(z.string().trim().min(1).max(100)).max(20),
  /** Who works on a goal. Left out: the agent of its chat, as it is. */
  agent: StepAgentSchema.optional(),
  /** Those who write the code, each with a model the person chose: `agent` then only plans, hands out the parts and checks them. Left out: whoever works writes it. */
  builders: z.array(BuilderSchema).min(1).max(mostAgents).optional(),
  /** It is the "Plan and delegate" that everybody is offered, with the models of this person; a copy of it is not. */
  planned: z.literal(true).optional(),
  /** The last one lands. */
  steps: z.array(StepSchema).min(1).max(mostSteps),
}).superRefine(({ agent, builders, steps }, context) => {
  if (builders && !agent?.model) context.addIssue({ code: 'custom', path: ['agent'], message: 'whoever plans for others needs a model' });
  const wrong = steps.at(-1)?.kind !== 'land' ? 'the last step has to land' : fault(steps);
  const ids = allSteps(steps).flatMap((step) => (step.kind === 'branch' ? [step.id, ...step.cases.map((one) => one.id)] : [step.id]));
  if (wrong) context.addIssue({ code: 'custom', path: ['steps'], message: wrong });
  else if (new Set(ids).size < ids.length) context.addIssue({ code: 'custom', path: ['steps'], message: 'two steps have the same id' });
});
export type Workflow = z.infer<typeof WorkflowSchema>;

/** Whether other agents write its code, or look at it on any of its ways. */
export const asksOthers = ({ builders, steps }: Pick<Workflow, 'builders' | 'steps'>): boolean => builders !== undefined || allSteps(steps).some(({ kind }) => kind === 'check');

/** A step on the way a goal takes, for its page. `open`: not shown yet. A step with `kind` `decide` is a command that has to say which way it goes. */
export const StepShownSchema = z.object({
  id: z.string(),
  kind: z.enum(['run', 'measure', 'check', 'ask', 'land', 'decide']),
  state: z.enum(['open', 'done', 'failed']),
  /** What it is about: a command, the name of a preset, a question. Left out: nothing to name. */
  text: z.string().optional(),
  /** Those the person chose for it, in the place of a preset. */
  agents: z.array(StepAgentSchema).optional(),
  /** Where several have to show it and not all have: so many have, of so many. */
  shown: z.number().int().optional(),
  of: z.number().int().optional(),
  target: z.string().optional(),
  does: z.enum(['read', 'try']).optional(),
  /** It has to show pictures. */
  pictures: z.literal(true).optional(),
  how: z.enum(['alone', 'merge', 'merge-push', 'pull-request']).optional(),
  /** It failed, and the workflow lets the goal go on all the same. */
  goesOn: z.literal(true).optional(),
});
export type StepShown = z.infer<typeof StepShownSchema>;

/** The way a goal takes. `built`: whether one of those who write its code has worked on it; left out: nobody is named for that. */
export const WayShownSchema = z.object({ name: z.string(), built: z.object({ state: z.enum(['open', 'done']), agents: z.array(StepAgentSchema) }).optional(), steps: z.array(StepShownSchema) });
export type WayShown = z.infer<typeof WayShownSchema>;
