import type { Goal, GoalLine, Proof, ProofKind } from '../../protocol/goals.ts';
import { isUnclear } from '../../protocol/measured.ts';
import type { OwnGoal } from '../../protocol/wire.ts';
import { facts, t, upperFirst, withMore, type WordKey } from '../words/words.ts';

export type GroupName = 'needsYou' | 'ready' | 'working' | 'done';
export interface Group {
  name: GroupName;
  goals: GoalLine[];
  /** The one the agent of the chat keeps by itself; it stands first. A group is there also with this alone. */
  own?: OwnGoal;
}

const order: GroupName[] = ['needsYou', 'ready', 'working', 'done'];
const groupOf: Record<GoalLine['state'], GroupName> = {
  'needs-you': 'needsYou', ready: 'ready', landing: 'ready', working: 'working', done: 'done', dropped: 'done',
};

/** What is reached stands with what is done, all else with what is worked on. */
export const groupOfOwn = ({ stands }: OwnGoal): 'working' | 'done' => (stands === 'reached' ? 'done' : 'working');

/** So many stand in it. */
export const sizeOf = ({ goals, own }: Group): number => goals.length + (own ? 1 : 0);

/** Of those that are ready, the ones in which something was decided without the person. */
export const decidedFirst = (a: GoalLine, b: GoalLine): number => Number((b.decidedAlone ?? 0) > 0) - Number((a.decidedAlone ?? 0) > 0);

/** `askers`: the goals of which a helper asks the person. Those that need the person stand first, the longest waiting on top; of what is done, the last. */
export function goalsOfChat(goals: GoalLine[], chatId: string, askers: ReadonlyMap<string, unknown> = new Map(), own?: OwnGoal): Group[] {
  const mine = Map.groupBy(goals.filter((goal) => goal.leadChatId === chatId), ({ id, state }) => (askers.has(id) ? 'needsYou' : groupOf[state]));
  return order.flatMap((name) => {
    const isOwns = own !== undefined && groupOfOwn(own) === name;
    if (!mine.has(name) && !isOwns) return [];
    return [{ name, ...(isOwns && { own }), goals: (mine.get(name) ?? []).toSorted((a, b) => (name === 'done' ? b.changedAt - a.changedAt : (name === 'ready' && decidedFirst(a, b)) || a.changedAt - b.changedAt)) }];
  });
}

/** What the core has seen of a goal, in one line. */
export function knownOf({ known, state, decidedAlone = 0 }: GoalLine): string {
  const last = new Map(known.map((one) => [one.kind, one]));
  const [tests, measure, read, tried] = [last.get('tests'), last.get('measure'), last.get('read'), last.get('tried')];
  const looked = tried ?? read;
  const parts: string[] = [];
  // First, for it is what the person has not seen yet.
  if (state === 'ready' && decidedAlone > 0) parts.push(t('goal.decidedAlone', { count: decidedAlone }));
  if (measure?.value) parts.push(t(measure.ok ? 'goal.known.measure' : 'goal.known.measureRed', { value: measure.value }));
  if (tests) parts.push(t(tests.ok ? 'goal.known.tests' : 'goal.known.testsRed'));
  else if (last.has('missing')) parts.push(t('goal.known.noTests'));
  // The person wanted to see it without.
  else if (state === 'ready') parts.push(t('goal.known.notRun'));
  if (looked) parts.push(t(looked.ok ? `goal.known.${looked.kind as 'read' | 'tried'}` : 'goal.known.faultsLeft'));
  else if (state === 'ready') parts.push(t('goal.known.notRead'));
  return facts(...parts);
}

const sums = [
  /^\s*(?:ℹ|#)\s*pass\s+([\d,]+)\s*$/gm,
  /^\s*Tests:?\s.*?([\d,]+) passed/gm,
  /(?:^|[\s:=])([\d,]+) passed\b/gm,
];

/** How many tests passed, as the runner's own last lines say it; null when they do not say it in one place. */
export function testsIn(printed: string): number | null {
  for (const sum of sums) {
    const found = [...printed.matchAll(sum)];
    if (found.length > 0) return found.length === 1 ? Number(found[0]![1]!.replaceAll(',', '')) : null;
  }
  return null;
}

export interface Shown {
  proof: Proof;
  /** The whole of it in one sentence. */
  name: string;
  /** The same in two: what came out, and what it stands for. */
  result: string;
  about?: string;
  /** What the same command measured first, before anything was changed. */
  before?: string;
}
type Turn = Goal['turns'][number];

/** What was wanted as a number stands first, then what every goal has. */
const places: ProofKind[] = ['measure', 'tests', 'read', 'tried'];

/** The proofs of this round, of each the last one: a command that ran again, a chat that looked again. */
export function proofsShown({ proofs, round, turns, workflow }: Goal, nameOf: (turn: Turn) => string): Shown[] {
  const last = new Map<string, Proof>();
  for (const proof of proofs) {
    if (proof.round !== round || proof.kind === 'missing') continue;
    // Each command of a workflow is a check of its own.
    const what = proof.kind === 'tests' ? (workflow ? proof.command : '') : proof.kind === 'measure' ? proof.command : proof.chatId;
    last.set(`${proof.kind} ${what}`, proof);
  }
  return [...last.values()]
    .sort((a, b) => places.indexOf(a.kind) - places.indexOf(b.kind) || a.at - b.at)
    .map((proof) => {
      if (proof.kind === 'measure') return measured(proof, proofs);
      if (proof.kind === 'tests') return { proof, name: testsName(proof), result: testsName(proof), about: proof.command };
      const turn = turns.find(({ chatId }) => chatId === proof.chatId);
      const agent = turn ? nameOf(turn) : t('goal.anAgent');
      const about = t(proof.kind === 'read' ? 'goal.readBy' : 'goal.triedBy', { agent });
      return { proof, name: withMore(about, faults(proof)), result: upperFirst(faults(proof)), about };
    });
}

function testsName({ ok, text }: Proof): string {
  if (!ok) return t('goal.testsFailed');
  const count = testsIn(text);
  return count ? t('goal.testsPassed', { count }) : t('goal.testsGreen');
}

function faults({ found = 0, fixed = 0 }: Proof): string {
  if (found === 0) return t('goal.noFaults');
  return fixed >= found ? t('goal.faultsAll', { count: found }) : t('goal.faults', { count: found, fixed });
}

/** Numbers stand as they were printed: written anew, one that was read wrong would look right. */
function measured(proof: Proof, all: Proof[]): Shown {
  const [, sign, than, unit = ''] = proof.target?.match(/^\s*(<=|>=|<|>|=)\s*(\S*\d\s*(.*?))\s*$/) ?? [];
  const withUnit = (text: string) => (unit && /\d$/.test(text) ? `${text} ${unit}` : text);
  if (proof.value === undefined) return { proof, name: t('goal.notMeasured'), result: t('goal.notMeasured'), about: proof.command };
  const value = withUnit(proof.value);
  const target = sign && t(`goal.target.${sign}` as WordKey, { than: than! });
  const name = target ? t(!proof.ok && isUnclear(proof) ? 'goal.unclear' : 'goal.measured', { value, target }) : t('goal.measuredOnly', { value });
  const first = all.find((one) => one.kind === 'measure' && one.command === proof.command);
  return { proof, name, result: value, about: target || proof.text || proof.command, ...(first && first !== proof && first.value !== undefined && { before: withUnit(first.value) }) };
}

/** What nobody has looked at: what the core sees missing, then the words of the agent. */
export function uncheckedOf({ proofs, round, state, missing }: Goal): string[] {
  const mine = proofs.filter((proof) => proof.round === round);
  const has = (kind: ProofKind) => mine.some((proof) => proof.kind === kind);
  const words = [...new Set(mine.filter(({ kind }) => kind === 'missing').map(({ text }) => text))];
  const isAtWork = state === 'working' || state === 'needs-you';
  const looks = (kind: ProofKind) => (isAtWork ? missing.includes(kind) && !has(kind) : !has(kind));
  return [
    ...(looks('tests') ? [t(isAtWork || missing.includes('tests') ? 'goal.testsNotRun' : 'goal.noTests')] : []),
    ...words,
    ...(looks('tried') ? [t('goal.notTried')] : []),
    // Who tried to break it has read it as well.
    ...(looks('read') && !has('tried') ? [t('goal.notRead')] : []),
  ];
}
