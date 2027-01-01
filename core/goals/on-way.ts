import type { Proof, ProofKind, Way } from '../../protocol/goals.ts';
import type { Taken } from '../../protocol/way-through.ts';
import { allSteps, type Check, showsPictures, type StepAgent, type StepShown, type Workflow } from '../../protocol/workflows.ts';

/** Commands the person wrote into it: each may run as the tests of the project may. */
export const commandsOf = ({ steps }: Pick<Workflow, 'steps'>): Set<string> => new Set(allSteps(steps).flatMap((step) => ('command' in step && step.command !== null ? [step.command] : [])));

type ByAnother = Extract<Check, { kind: 'check' }>;
/** The checks whose agents the person chose one by one. A helper called by such a name begins as all of them, as with a preset. */
const ownTeams = ({ steps }: Pick<Workflow, 'steps'>) => allSteps(steps).flatMap((step) => (step.kind === 'check' && step.agents ? [{ id: step.id, agents: step.agents }] : [])).map((one, at) => ({ ...one, name: `check-${at + 1}` }));
/** Those who write the code, each called by itself: whoever plans gives every part to one of them. */
const workers = ({ builders = [] }: Pick<Workflow, 'builders'>) => builders.map((one, at) => ({ name: `worker-${at + 1}`, agents: [one as StepAgent] }));
export const agentsCalled = (workflow: Pick<Workflow, 'builders' | 'steps'> | null, name: string | undefined): StepAgent[] | undefined => (workflow && name !== undefined ? [...workers(workflow), ...ownTeams(workflow)].find((one) => one.name === name)?.agents : undefined);
/** An agent as `helper_start` takes it. */
const orderFor = ({ adapter, model, effort }: StepAgent) => `provider "${adapter}"${model === null ? '' : `, model ${JSON.stringify(model)}`}${effort === null ? '' : `, effort "${effort}"`}`;
const workersIn = (workflow: Pick<Workflow, 'builders'>) => workers(workflow).map(({ name, agents }) => `"${name}" (${orderFor(agents[0]!)})`).join(', ');

type Shown = Pick<Proof, 'kind' | 'ok' | 'old' | 'command' | 'target' | 'pictures' | 'chatId' | 'at'>;
export interface Seen {
  /** Those of the round, the oldest first. */
  proofs: Shown[];
  /** The questions the person said yes to. */
  agreed: string[];
  /** The command that tests the project, where it is set. */
  tests: string | null;
  /** Those who have to show a check, each of them; null: any one other agent. */
  teamOf(check: Pick<ByAnother, 'who' | 'agents'>): StepAgent[] | null;
  isBy(chatId: string | null, agent: StepAgent): boolean;
  /** When the person last said to go on: faults that a reviewer has left before that hold nothing up, for it may be gone. */
  since?: number;
}
/** `missing`: where several have to show it, those who have not. */
export type Standing = Check & Pick<StepShown, 'state' | 'goesOn'> & { missing?: StepAgent[]; of?: number };

const kindOf = { read: 'read', try: 'tried' } as const;

/** The proofs that speak of a check. */
function proofsFor(check: Check, { steps }: Pick<Workflow, 'steps'>, { proofs, tests, teamOf, isBy }: Omit<Seen, 'agreed'>): Shown[] {
  switch (check.kind) {
    case 'ask': return [];
    case 'measure': return proofs.filter(({ kind, command, target }) => kind === 'measure' && command === check.command && target === check.target);
    case 'check': {
      const team = teamOf(check);
      // What has faults is about to change, so nobody has to show it.
      return proofs.filter(({ kind, ok, chatId, pictures = [] }) => kind === kindOf[check.does] && (!team || team.some((one) => isBy(chatId, one))) && (!ok || pictures.length > 0 || !showsPictures(check)));
    }
    case 'run': {
      if (check.command !== null) return proofs.filter(({ kind, command }) => kind === 'tests' && command === check.command);
      // What another step names is not what tests the project.
      const others = commandsOf({ steps });
      return proofs.filter(({ kind, command }) => kind === 'tests' && (command === tests || !others.has(command ?? '')));
    }
  }
}

/** How each check of the way stands. Two that want the same need two agents. */
export function standing(checks: Check[], workflow: Pick<Workflow, 'steps'>, seen: Seen): Standing[] {
  const used = new Set<string | null>();
  const stateOf = (check: Check): Pick<Standing, 'state' | 'goesOn' | 'missing' | 'of'> => {
    if (check.kind === 'ask') return { state: seen.agreed.includes(check.id) ? 'done' : 'open' };
    const its = proofsFor(check, workflow, seen);
    const by = ({ ok }: Shown): Pick<Standing, 'state' | 'goesOn'> => (ok ? { state: 'done' } : check.fails === 'on' ? { state: 'done', goesOn: true } : { state: 'failed' });
    if (check.kind !== 'check') {
      const last = its.at(-1);
      // Red tests cannot be talked away with "there are none".
      if (check.kind === 'run' && check.command === null && !last) return { state: seen.proofs.findLast(({ kind }) => kind === 'missing')?.old === false ? 'done' : 'open' };
      return !last || last.old ? { state: 'open' } : by(last);
    }
    const isForgiven = ({ ok, at }: Shown) => !ok && check.fails !== 'on' && at <= (seen.since ?? 0);
    const last = [...new Map(its.map((proof) => [proof.chatId, proof])).values()].filter((proof) => !proof.old && !used.has(proof.chatId) && !isForgiven(proof));
    const red = last.find(({ ok }) => !ok);
    const team = seen.teamOf(check);
    const many = team && team.length > 1 ? { of: team.length } : {};
    if (red && check.fails !== 'on') return { state: 'failed', ...many };
    // Each chat stands for one of them. Who is named with a model takes its chat before one that would do with any.
    const places = team?.toSorted((one, other) => Number(one.model === null) - Number(other.model === null)) ?? [null];
    const missing = places.filter((one) => {
      const its = last.find(({ chatId }) => !used.has(chatId) && (one === null || seen.isBy(chatId, one)));
      if (its) used.add(its.chatId);
      return !its;
    });
    if (missing.length > 0) return { state: 'open', ...many, ...(many.of && { missing: missing.filter((one) => one !== null) }) };
    return by(red ?? last[0]!);
  };
  // Who asks for one agent by name takes it before those that take any.
  const states = new Map([...checks].sort((one, other) => Number(isOpenToAll(one)) - Number(isOpenToAll(other))).map((check) => [check.id, stateOf(check)]));
  return checks.map((check) => ({ ...check, ...states.get(check.id)! }));
}
const isOpenToAll = (check: Check) => check.kind === 'check' && check.who === null && !check.agents;

/** Whether this proof was one failure too many for its check, so that the person is asked. `since`: when they last said how to go on. */
export function isTooMuch(proof: Shown, checks: Standing[], workflow: Pick<Workflow, 'steps'>, seen: Omit<Seen, 'agreed'>, since: number): Standing | null {
  if (proof.ok || proof.old) return null;
  return checks.find((check) => triesLeft(proof, check, workflow, seen, since) === 0) ?? null;
}

/** So many more failures of its check until the person is asked; null: it does not speak of this one, or that asks nobody. */
export function triesLeft(proof: Shown, check: Check, workflow: Pick<Workflow, 'steps'>, seen: Omit<Seen, 'agreed'>, since: number): number | null {
  if (check.kind === 'ask' || check.fails === 'on') return null;
  const failed = proofsFor(check, workflow, seen).filter(({ ok, at }) => !ok && at > since);
  if (!failed.some(({ at }) => at === proof.at)) return null;
  // Several that find faults in the same change are one failure: whoever has found some most often counts.
  const team = check.kind === 'check' ? seen.teamOf(check) : null;
  const count = team ? Math.max(...team.map((one) => failed.filter(({ chatId }) => seen.isBy(chatId, one)).length)) : failed.length;
  return Math.max(0, (check.fails === 'ask' ? 0 : check.times) + 1 - count);
}

export const kindsOf = (checks: Check[]): ProofKind[] =>
  [...new Set(checks.flatMap((check): ProofKind[] => (check.kind === 'ask' ? [] : [check.kind === 'run' ? 'tests' : check.kind === 'measure' ? 'measure' : kindOf[check.does]])))];

/** For its page. */
export function shownOf(checks: Standing[], { lands, decides }: Pick<Taken, 'lands' | 'decides'>): StepShown[] {
  return [
    ...checks.map((check): StepShown => {
      const { id, kind, goesOn, missing, of } = check;
      const its = { id, kind, state: goesOn ? 'failed' : check.state, ...(goesOn && { goesOn }) } as const;
      if (check.kind === 'ask') return { ...its, text: check.question };
      if (check.kind === 'check') return { ...its, does: check.does, ...(showsPictures(check) && { pictures: true as const }), ...(check.agents ? { agents: check.agents } : check.who !== null && { text: check.who }), ...(missing && { shown: of! - missing.length, of }) };
      return { ...its, ...(check.command !== null && { text: check.command }), ...(check.kind === 'measure' && { target: check.target }) };
    }),
    ...(decides ? [{ id: decides.id, kind: 'decide' as const, state: 'open' as const, text: decides.command }] : []),
    ...(lands ? [{ id: lands.id, kind: 'land' as const, state: 'open' as const, ...(lands.how !== null && { how: lands.how }) }] : []),
  ];
}

/** What whoever works is told of how to go about it and what to use; '' where the workflow names nothing. It takes nothing away. */
export const usesOf = ({ workflow }: Pick<Way, 'workflow'>): string => (workflow ? [
  workflow.builders && plans(workflow),
  workflow.uses.length > 0 && `The person wants you to use these for it, beside all you have: ${workflow.uses.join(', ')}.`,
].filter(Boolean).join(' ') : '');

const plans = (workflow: Pick<Workflow, 'builders'>) => 'The person wants you to plan this goal and to check it, while others write the code. Read what it takes, then write the plan as a message: its parts, and for each the files, what has to come out and how that is checked. '
  + `Do not wait for a yes to it. Give every part to one of these with helper_start, by its name and without a role: ${workersIn(workflow)}. Choose whoever fits the part; not all of them need to get one, and one may get several. `
  + 'They know nothing of this chat, so the task says all they need. Parts that touch none of the same files may run side by side; the others go one after the other. '
  + 'When one ends, read the difference itself, not only its report, and give what is wrong back to the same one with "to". Write no code yourself beyond a few lines that join the parts. A goal too small to be parted goes to one of them whole.';

/** What a maker is told as long as none of those who write the code has worked on the goal. */
export const notBuilt = (workflow: Pick<Workflow, 'builders'>): string => `None of those who write the code has finished a part of it yet. Give them the parts of your plan with helper_start, by name and without a role: ${workersIn(workflow)}.`;

/** What a maker is told of what is still open, in the order in which it is asked for. */
export function wantedOf(open: (Check & Pick<Standing, 'missing' | 'of'>)[], decides: Taken['decides'], { delegation, workflow }: Pick<Way, 'delegation'> & Partial<Pick<Way, 'workflow'>>): string {
  // What comes behind a question waits for its answer, and may never come.
  const upTo = open.findIndex(({ kind }) => kind === 'ask');
  const next = upTo < 0 ? open : open.slice(0, upTo);
  const end = upTo >= 0 ? 'Then call goal_ready: CinderTrack asks the person before it goes on.' : decides ? 'Then call goal_ready: CinderTrack looks which way it goes from there.' : 'Then call goal_ready.';
  if (next.length === 0) return end.replace('Then call', 'Call');
  const byAnother = (check: (typeof open)[number] & ByAnother) => {
    const does = check.does === 'read' ? 'read' : 'try';
    const uses = check.uses.length > 0 ? `, and tell it to use ${check.uses.join(', ')}` : '';
    if (delegation.how === 'off') return `Another chat has to ${does} it: ask the person for one with goal_ask.`;
    const role = `role "${check.does === 'read' ? 'reader' : 'breaker'}"`;
    const { missing = [], of = 1 } = check;
    if (missing.length < of && missing.length > 0) {
      return `${of} helpers have to ${does} it, and ${of - missing.length} of them have shown it for these files. Wait for the others if they still work. For one that has ended without showing it, helper_start with ${role} and ${missing.map(orderFor).join('; or ')}${uses}.`;
    }
    const name = check.agents ? workflow && ownTeams(workflow).find(({ id }) => id === check.id)?.name : check.who;
    return `Have ${of > 1 ? `${of} helpers` : 'a helper'} ${does} it: helper_start with ${role}${name ? ` and name "${name}"` : ''}${uses}.${of > 1 ? ' That one call begins all of them, and each has to show it.' : ''}${showsPictures(check) ? ' It has to show pictures; if it says that none can be taken, ask the person with goal_ask.' : ''}`;
  };
  const how = (check: (typeof open)[number]): string => {
    switch (check.kind) {
      case 'run': return check.command === null ? 'Run the tests with goal_prove, kind "tests", only those of what you changed and with no pipe or `;`; if the project has none, say so with kind "missing".'
        : `goal_prove with kind "tests" and exactly this command: ${check.command}`;
      case 'measure': return `goal_prove with kind "measure", exactly this command: ${check.command}\nand the target "${check.target}"`;
      case 'check': return byAnother(check);
      case 'ask': return '';
    }
  };
  return `Still wanted, in this order, for the files as they are now:\n${next.map((check, at) => `${at + 1}. ${how(check)}`).join('\n')}\n${end}`;
}
