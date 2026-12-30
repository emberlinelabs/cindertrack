import type { Proof, ProofKind, Way } from '../../protocol/goals.ts';
import type { Taken } from '../../protocol/way-through.ts';
import { allSteps, type Check, showsPictures, type StepShown, type Workflow } from '../../protocol/workflows.ts';

/** Commands the person wrote into it: each may run as the tests of the project may. */
export const commandsOf = ({ steps }: Pick<Workflow, 'steps'>): Set<string> => new Set(allSteps(steps).flatMap((step) => ('command' in step && step.command !== null ? [step.command] : [])));

type Shown = Pick<Proof, 'kind' | 'ok' | 'old' | 'command' | 'target' | 'pictures' | 'chatId' | 'at'>;
export interface Seen {
  /** Those of the round, the oldest first. */
  proofs: Shown[];
  /** The questions the person said yes to. */
  agreed: string[];
  /** The command that tests the project, where it is set. */
  tests: string | null;
  /** Whether a chat is one of the agents of this preset. */
  isBy(chatId: string | null, who: string): boolean;
  /** When the person last said to go on: faults that a reviewer has left before that hold nothing up, for it may be gone. */
  since?: number;
}
export type Standing = Check & Pick<StepShown, 'state' | 'goesOn'>;

const kindOf = { read: 'read', try: 'tried' } as const;

/** The proofs that speak of a check. */
function proofsFor(check: Check, { steps }: Pick<Workflow, 'steps'>, { proofs, tests, isBy }: Omit<Seen, 'agreed'>): Shown[] {
  switch (check.kind) {
    case 'ask': return [];
    case 'measure': return proofs.filter(({ kind, command, target }) => kind === 'measure' && command === check.command && target === check.target);
    // What has faults is about to change, so nobody has to show it.
    case 'check': return proofs.filter(({ kind, ok, chatId, pictures = [] }) => kind === kindOf[check.does] && (check.who === null || isBy(chatId, check.who)) && (!ok || pictures.length > 0 || !showsPictures(check)));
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
  const stateOf = (check: Check): Pick<Standing, 'state' | 'goesOn'> => {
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
    if (!last[0] || (red && check.fails !== 'on')) return { state: red ? 'failed' : 'open' };
    used.add(last[0].chatId);
    return by(red ?? last[0]);
  };
  // Who asks for one agent by name takes it before those that take any.
  const states = new Map([...checks].sort((one, other) => Number(isOpenToAll(one)) - Number(isOpenToAll(other))).map((check) => [check.id, stateOf(check)]));
  return checks.map((check) => ({ ...check, ...states.get(check.id)! }));
}
const isOpenToAll = (check: Check) => check.kind === 'check' && check.who === null;

/** Whether this proof was one failure too many for its check, so that the person is asked. `since`: when they last said how to go on. */
export function isTooMuch(proof: Shown, checks: Standing[], workflow: Pick<Workflow, 'steps'>, seen: Omit<Seen, 'agreed'>, since: number): Standing | null {
  if (proof.ok || proof.old) return null;
  return checks.find((check) => triesLeft(proof, check, workflow, seen, since) === 0) ?? null;
}

/** So many more failures of its check until the person is asked; null: it does not speak of this one, or that asks nobody. */
export function triesLeft(proof: Shown, check: Check, workflow: Pick<Workflow, 'steps'>, seen: Omit<Seen, 'agreed'>, since: number): number | null {
  if (check.kind === 'ask' || check.fails === 'on') return null;
  const failed = proofsFor(check, workflow, seen).filter(({ ok, at }) => !ok && at > since);
  return failed.some(({ at }) => at === proof.at) ? Math.max(0, (check.fails === 'ask' ? 0 : check.times) + 1 - failed.length) : null;
}

export const kindsOf = (checks: Check[]): ProofKind[] =>
  [...new Set(checks.flatMap((check): ProofKind[] => (check.kind === 'ask' ? [] : [check.kind === 'run' ? 'tests' : check.kind === 'measure' ? 'measure' : kindOf[check.does]])))];

/** For its page. */
export function shownOf(checks: Standing[], { lands, decides }: Pick<Taken, 'lands' | 'decides'>): StepShown[] {
  return [
    ...checks.map((check): StepShown => {
      const { id, kind, goesOn } = check;
      const its = { id, kind, state: goesOn ? 'failed' : check.state, ...(goesOn && { goesOn }) } as const;
      if (check.kind === 'ask') return { ...its, text: check.question };
      if (check.kind === 'check') return { ...its, does: check.does, ...(showsPictures(check) && { pictures: true as const }), ...(check.who !== null && { text: check.who }) };
      return { ...its, ...(check.command !== null && { text: check.command }), ...(check.kind === 'measure' && { target: check.target }) };
    }),
    ...(decides ? [{ id: decides.id, kind: 'decide' as const, state: 'open' as const, text: decides.command }] : []),
    ...(lands ? [{ id: lands.id, kind: 'land' as const, state: 'open' as const, ...(lands.how !== null && { how: lands.how }) }] : []),
  ];
}

/** What whoever works is told to use; '' where the workflow names nothing. It takes nothing away. */
export const usesOf = ({ workflow }: Pick<Way, 'workflow'>): string => (workflow && workflow.uses.length > 0 ? `The person wants you to use these for it, beside all you have: ${workflow.uses.join(', ')}.` : '');

/** What a maker is told of what is still open, in the order in which it is asked for. */
export function wantedOf(open: Check[], decides: Taken['decides'], { delegation }: Pick<Way, 'delegation'>): string {
  // What comes behind a question waits for its answer, and may never come.
  const upTo = open.findIndex(({ kind }) => kind === 'ask');
  const next = upTo < 0 ? open : open.slice(0, upTo);
  const end = upTo >= 0 ? 'Then call goal_ready: CinderTrack asks the person before it goes on.' : decides ? 'Then call goal_ready: CinderTrack looks which way it goes from there.' : 'Then call goal_ready.';
  if (next.length === 0) return end.replace('Then call', 'Call');
  const byAnother = (check: Extract<Check, { kind: 'check' }>) => {
    const does = check.does === 'read' ? 'read' : 'try';
    const uses = check.uses.length > 0 ? `, and tell it to use ${check.uses.join(', ')}` : '';
    if (delegation.how === 'off') return `Another chat has to ${does} it: ask the person for one with goal_ask.`;
    return `Have a helper ${does} it: helper_start with role "${check.does === 'read' ? 'reader' : 'breaker'}"${check.who === null ? '' : ` and name "${check.who}"`}${uses}.${showsPictures(check) ? ' It has to show pictures; if it says that none can be taken, ask the person with goal_ask.' : ''}`;
  };
  const how = (check: Check): string => {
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
