import { newId } from '../../protocol/ids.ts';
import type { Facts } from '../../protocol/way-through.ts';
import { allSteps, ends, mostDeep, mostSteps, type Branch, type Builder, type Case, type Condition, type Step, type Workflow } from '../../protocol/workflows.ts';

/** Laying a workflow: each act gives back a new one, and nothing that the core would refuse. */

export type Kind = Step['kind'];
/** The list of a workflow itself, beside those of the cases. */
export const main = 'main';
/** A place between two steps: before the one that stands at `at` now. */
export interface Spot { list: string; at: number }

const failing = { fails: 'back', times: 3 } as const;
const caseOf = (when: Condition | null, ...steps: Step[]): Case => ({ id: newId(), when, steps });
export const large = { lines: 200, files: 5 };
/** A new step, as it stands before anybody has changed it. `question`: in the language of the person. */
export function newStep(kind: Kind, question: string): Step {
  const id = newId();
  switch (kind) {
    case 'run': return { kind, id, command: null, ...failing };
    case 'measure': return { kind, id, command: 'npm run bench', target: '< 500 ms', ...failing };
    case 'check': return { kind, id, does: 'read', who: null, uses: [], ...failing };
    case 'ask': return { kind, id, question };
    case 'land': return { kind, id, how: null };
    case 'branch': return { kind, id, cases: [caseOf({ kind: 'large', ...large }), caseOf(null)] };
  }
}

/** To begin with: the levels as workflows, and one that goes by what a change may break. */
export const samples = {
  risk: (question: string): Pick<Workflow, 'uses' | 'steps'> => ({ uses: ['lean'], steps: [
    newStep('run', ''),
    { kind: 'branch', id: newId(), cases: [
      caseOf({ kind: 'risky' }, newStep('check', ''), { kind: 'check', id: newId(), does: 'try', who: null, uses: ['try-it'], ...failing }, newStep('ask', question)),
      caseOf({ kind: 'large', ...large }, newStep('check', '')),
      caseOf(null, { kind: 'land', id: newId(), how: 'alone' }),
    ] },
    { kind: 'land', id: newId(), how: 'pull-request' },
  ] }),
  /** For what one sees: it costs the most, so it is taken only where files of the interface change. */
  screens: (question: string) => ({ uses: ['lean'], steps: [
    newStep('run', ''),
    { kind: 'branch', id: newId(), cases: [
      caseOf({ kind: 'files', files: ['web/**', '*.css', '*.scss', '*.html', '*.tsx', '*.jsx', '*.vue', '*.svelte', '*.swift'] }, newStep('check', ''), { kind: 'check', id: newId(), does: 'try', who: null, uses: ['try-it'], pictures: true, ...failing }, newStep('ask', question)),
      caseOf({ kind: 'large-or-risky', ...large }, newStep('check', '')),
      caseOf(null),
    ] },
    newStep('land', ''),
  ] }),
  saver: () => ({ uses: [], steps: [newStep('run', ''), newStep('land', '')] }),
  balanced: () => ({ uses: [], steps: [newStep('run', ''), { kind: 'branch', id: newId(), cases: [caseOf({ kind: 'large-or-risky', ...large }, newStep('check', '')), caseOf(null)] } satisfies Branch, newStep('land', '')] }),
  thorough: () => ({ uses: [], steps: [newStep('run', ''), newStep('check', ''), { kind: 'check', id: newId(), does: 'try', who: null, uses: [], ...failing } satisfies Step, newStep('land', '')] }),
} satisfies Record<string, (question: string) => Pick<Workflow, 'uses' | 'steps'>>;
export type Sample = keyof typeof samples;
/** One plans, others write the code. `review`: who looks at it once more; null: only the one who planned. */
export const plannedWith = (agent: Builder, builders: Builder[], review: Builder | null): Pick<Workflow, 'uses' | 'agent' | 'builders' | 'steps'> =>
  ({ uses: ['lean'], agent, builders, steps: [newStep('run', ''), ...(review ? [{ kind: 'check', id: newId(), does: 'read', who: null, agents: [review], uses: [], ...failing } satisfies Step] : []), newStep('land', '')] });

/** The same steps under new ids. */
const anew = (steps: Step[]): Step[] => steps.map((step) => (step.kind === 'branch' ? { ...step, id: newId(), cases: step.cases.map((one) => ({ ...one, id: newId(), steps: anew(one.steps) })) } : { ...step, id: newId() }));
export const copyOf = ({ planned: _, ...its }: Workflow, name: string): Workflow => ({ ...its, id: newId(), name, steps: anew(its.steps) });
/** A name that none of them has: "By risk", "By risk 2". */
export function freeName(name: string, taken: string[]): string {
  const isTaken = (one: string) => taken.some((other) => other.toLowerCase() === one.toLowerCase());
  for (let count = 1; ; count++) {
    const one = count === 1 ? name : `${name} ${count}`;
    if (!isTaken(one)) return one;
  }
}

/** Each list of steps, with how many branches it lies in. */
function listsOf(steps: Step[], list = main, depth = 0): { list: string; steps: Step[]; depth: number }[] {
  return [{ list, steps, depth }, ...steps.flatMap((step) => (step.kind === 'branch' ? step.cases.flatMap((one) => listsOf(one.steps, one.id, depth + 1)) : []))];
}
export function whereIs({ steps }: Pick<Workflow, 'steps'>, id: string): (Spot & { step: Step; steps: Step[] }) | null {
  for (const { list, steps: its } of listsOf(steps)) {
    const at = its.findIndex((step) => step.id === id);
    if (at >= 0) return { list, at, step: its[at]!, steps: its };
  }
  return null;
}
const depthOf = (step: Step): number => (step.kind === 'branch' ? 1 + Math.max(...step.cases.flatMap((one) => one.steps.map(depthOf)), 0) : 0);

/** Whether a step may stand there. The last landing of all stays where it is, and nothing comes behind one. `moved`: it stands in the workflow already. */
export function fits({ steps }: Pick<Workflow, 'steps'>, step: Step | Kind, { list, at }: Spot, moved = false): boolean {
  const its = listsOf(steps).find((one) => one.list === list);
  const kind = typeof step === 'string' ? step : step.kind;
  if (!its || (at >= its.steps.length && ends(its.steps))) return false;
  const isInside = moved && its.steps.some((one) => one === step);
  if (its.steps.length >= mostSteps && !isInside) return false;
  if (moved && typeof step !== 'string' && listsOf([step]).some((one) => one.list === list && list !== main)) return false;
  if (kind === 'land') return list !== main && at === its.steps.length;
  return kind !== 'branch' || its.depth + (typeof step === 'string' ? 1 : depthOf(step)) <= mostDeep;
}

function inList(steps: Step[], list: string, change: (steps: Step[]) => Step[], here = main): Step[] {
  const next = steps.map((step) => (step.kind === 'branch' ? { ...step, cases: step.cases.map((one) => ({ ...one, steps: inList(one.steps, list, change, one.id) })) } : step));
  return here === list ? change(next) : next;
}
export const put = (its: Workflow, step: Step, { list, at }: Spot): Workflow => ({ ...its, steps: inList(its.steps, list, (steps) => steps.toSpliced(at, 0, step)) });
export function take(its: Workflow, id: string): Workflow {
  const from = whereIs(its, id);
  return from ? { ...its, steps: inList(its.steps, from.list, (steps) => steps.toSpliced(from.at, 1)) } : its;
}
export function move(its: Workflow, id: string, to: Spot): Workflow {
  const from = whereIs(its, id);
  if (!from || !fits(its, from.step, to, true)) return its;
  return put(take(its, id), from.step, from.list === to.list && from.at < to.at ? { ...to, at: to.at - 1 } : to);
}
/** Every place there is, from the top to the bottom, those in the ways of a branch where one reads them. */
const spotsOf = (steps: Step[], list = main): Spot[] =>
  [...steps.flatMap((step, at) => [{ list, at }, ...(step.kind === 'branch' ? step.cases.flatMap((one) => spotsOf(one.steps, one.id)) : [])]), { list, at: steps.length }];
/** The next place it may stand at, up or down, so that whoever has no mouse gets it into another way too. Null: it cannot go further. */
export function next(its: Workflow, id: string, by: 1 | -1): Spot | null {
  const from = whereIs(its, id)!;
  const all = spotsOf(its.steps);
  const here = all.findIndex(({ list, at }) => list === from.list && at === from.at);
  // Right behind itself it stands where it is.
  return (by === 1 ? all.slice(here + 1) : all.slice(0, here).reverse()).find((to) => !(to.list === from.list && to.at === from.at + 1) && fits(its, from.step, to, true)) ?? null;
}
/** The last landing belongs to the workflow, and is neither moved nor taken away. */
export const isFixed = ({ steps }: Pick<Workflow, 'steps'>, id: string): boolean => steps.at(-1)?.id === id;

const everywhere = (steps: Step[], change: (step: Step) => Step): Step[] =>
  steps.map((step) => change(step.kind === 'branch' ? { ...step, cases: step.cases.map((one) => ({ ...one, steps: everywhere(one.steps, change) })) } : step));
export const change = <S extends Step>(its: Workflow, step: S, part: Partial<S>): Workflow => ({ ...its, steps: everywhere(its.steps, (one) => (one.id === step.id ? { ...one, ...part } : one)) });

/** What an agent is told to use: whoever works (`id` null), or one that looks. */
export function use(its: Workflow, id: string | null, name: string, isOn = true): Workflow {
  const withIt = (uses: string[]) => (isOn ? [...new Set([...uses, name])] : uses.filter((one) => one !== name));
  if (id === null) return { ...its, uses: withIt(its.uses) };
  return { ...its, steps: everywhere(its.steps, (one) => (one.id === id && one.kind === 'check' ? { ...one, uses: withIt(one.uses) } : one)) };
}
export const usedIn = ({ uses, steps }: Workflow): string[] => [...new Set([...uses, ...allSteps(steps).flatMap((step) => (step.kind === 'check' ? step.uses : []))])];

/** Changes to try a workflow with: four that everybody has, and one for each file or command it asks about. */
export interface Trial { id: string; name: 'small' | 'large' | 'risky' | 'failed' | { files: string } | { command: string }; facts: Facts }
export function trialsOf({ steps }: Pick<Workflow, 'steps'>): Trial[] {
  const facts = (path: string, lines: number, more: Partial<Facts> = {}): Facts => ({ files: [{ path, added: lines, removed: 0 }], hasFailed: false, said: {}, needsTests: false, ...more });
  const cases = allSteps(steps).flatMap((step) => (step.kind === 'branch' ? step.cases : []));
  // What nobody was asked is a no.
  const no = Object.fromEntries(cases.filter(({ when }) => when?.kind === 'command').map(({ id }) => [id, false]));
  const own = cases.flatMap(({ id, when }): Trial[] => {
    if (when?.kind === 'files') return [{ id, name: { files: when.files.join(', ') }, facts: facts(when.files[0]!.replaceAll('**', 'a/b').replaceAll('*', 'a'), 20, { said: no }) }];
    return when?.kind === 'command' ? [{ id, name: { command: when.command }, facts: facts('src/list.ts', 20, { said: { ...no, [id]: true } }) }] : [];
  });
  return [
    { id: 'small', name: 'small', facts: facts('src/list.ts', 20, { said: no }) },
    { id: 'large', name: 'large', facts: facts('src/list.ts', 1_000_001, { said: no }) },
    { id: 'risky', name: 'risky', facts: facts('src/sign-in.ts', 20, { said: no }) },
    { id: 'failed', name: 'failed', facts: facts('src/list.ts', 20, { said: no, hasFailed: true }) },
    ...own,
  ];
}
