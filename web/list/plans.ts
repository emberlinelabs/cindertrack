import { ownAccount, payerOf } from '../../protocol/accounts.ts';
import type { Plan, SettingValues } from '../../protocol/services.ts';
import { facts, share, t } from '../words/words.ts';

/** `payer` and `who`: only of an agent with several accounts, each of which has a plan of its own. */
export type AgentPlan = Omit<Plan['agents'][number], 'accounts' | 'accountName'> & { payer?: string; who?: string };
export type Meter = AgentPlan['meters'][number];

/** All plans there are: of an agent with several accounts one for each, the person's own first. */
export const plansIn = (plan: Plan | null | undefined): AgentPlan[] => (plan?.agents ?? []).flatMap(({ accounts = [], accountName, ...own }): AgentPlan[] => (accounts.length === 0 ? [own] : [
  { ...own, payer: payerOf(own.adapter, ownAccount), who: accountName ?? t('settings.agent.accounts.own') },
  ...accounts.map(({ id, name, ...its }) => ({ adapter: own.adapter, label: own.label, ...its, payer: payerOf(own.adapter, id), who: name })),
]));
export const payerIn = ({ adapter, payer = adapter }: Pick<AgentPlan, 'adapter' | 'payer'>): string => payer;

const day = 86_400_000;
const spans = ['5h', 'day', 'week', 'month', null];

/** Whole percents: more is more than the providers know. */
export const partOf = (used: number): string => share(Math.round(used * 100) / 100);
/** From here on a plan is near its end. By the number a person reads. */
export const isNearEnd = ({ share, blocked }: Pick<Meter, 'share' | 'blocked'>): boolean => blocked || Math.round(share * 100) >= 80;

/** The meters that still say something, the shortest time first: told within a day, or of a time that runs on. One whose time is over holds no more. */
export const heardOf = ({ meters }: AgentPlan, now: number): Meter[] => meters
  .filter(({ at, resetsAt }) => now - at < day || (resetsAt !== null && resetsAt > now))
  .map((meter) => (meter.resetsAt !== null && meter.resetsAt <= now ? { ...meter, share: 0, blocked: false } : meter))
  .sort((a, b) => spans.indexOf(a.span) - spans.indexOf(b.span));

export interface Group { name: string | null; meters: Meter[] }
/** A kind of models nobody has begun with: the provider names no end then. */
export const isUnused = ({ name, meters }: Group): boolean => name !== null && meters.every(({ share, resetsAt }) => share === 0 && resetsAt === null);

/** By the kind of models they count: those for all of them first, without a name, what is not used yet last. A meter of a time we do not know goes by its own. */
export function groupsOf(meters: Meter[]): Group[] {
  const groups = Map.groupBy(meters, ({ only, span, id }) => only ?? (span ? null : id));
  const rank = (group: Group) => (group.name === null ? 0 : isUnused(group) ? 2 : 1);
  return [...groups].map(([name, its]) => ({ name, meters: its })).sort((a, b) => rank(a) - rank(b));
}

/** What the gauge says of a plan. */
export interface Fill {
  adapter: string;
  /** Whose plan it is (`payerOf`). */
  payer: string;
  label: string;
  meter: Meter;
  /** Nothing works any more; until when, if that is known. */
  isUsedUp: boolean;
  until: number | null;
}

const weight = ({ share, blocked }: Meter) => (blocked ? 2 : share);

/**
 * The fullest meter that counts. That is one for all models; where a plan has one for some of them beside it, that one stops only those, and stands in the panel
 * alone. A plan that is all pools (Antigravity) shows the fullest of them, and is used up only when every pool is. Null: nothing was heard lately.
 */
export function fillOf(agent: AgentPlan, now: number): Fill | null {
  const heard = heardOf(agent, now);
  const forAll = heard.filter(({ span, only }) => span && !only);
  const pools = forAll.length > 0 ? [forAll] : groupsOf(heard).map(({ meters }) => meters);
  if (pools.length === 0) return null;
  // A pool goes on when the last of its meters that stop it begins anew, the plan with the first pool.
  const ends = pools.map((pool) => Math.max(0, ...pool.filter(({ blocked }) => blocked).map(({ resetsAt }) => resetsAt ?? Infinity)));
  const until = Math.min(...ends);
  return {
    adapter: agent.adapter, payer: payerIn(agent), label: facts(agent.label, agent.who), isUsedUp: until > 0, until: until > 0 && until < Infinity ? until : null,
    meter: pools.flat().reduce((most, one) => (weight(one) > weight(most) ? one : most)),
  };
}

export const fullest = (fills: Fill[]): Fill | undefined => fills.toSorted((a, b) => weight(b.meter) - weight(a.meter))[0];

/** Which of them stand at the foot. `ofChat`: whose plan the open chat uses; without one, or where its plan says nothing, the plan nearest to its end. */
export function chosenOf(fills: Fill[], setting: SettingValues['usageAtFoot'], ofChat: string | null): Fill[] {
  if (setting !== 'chat') return setting.flatMap((id) => fills.find(({ adapter }) => adapter === id) ?? []);
  const one = fills.find(({ payer }) => payer === ofChat) ?? fullest(fills);
  return one ? [one] : [];
}
