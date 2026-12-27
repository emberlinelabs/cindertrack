import type { Plan, SettingValues } from '../../protocol/services.ts';
import { share } from '../words/words.ts';

export type AgentPlan = Plan['agents'][number];
export type Meter = AgentPlan['meters'][number];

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
    adapter: agent.adapter, label: agent.label, isUsedUp: until > 0, until: until > 0 && until < Infinity ? until : null,
    meter: pools.flat().reduce((most, one) => (weight(one) > weight(most) ? one : most)),
  };
}

export const fullest = (fills: Fill[]): Fill | undefined => fills.toSorted((a, b) => weight(b.meter) - weight(a.meter))[0];

/** Which of them stand at the foot. `ofChat`: the agent of the open chat; without one, or where its plan says nothing, the plan nearest to its end. */
export function chosenOf(fills: Fill[], setting: SettingValues['usageAtFoot'], ofChat: string | null): Fill[] {
  if (setting !== 'chat') return setting.flatMap((id) => fills.find(({ adapter }) => adapter === id) ?? []);
  const one = fills.find(({ adapter }) => adapter === ofChat) ?? fullest(fills);
  return one ? [one] : [];
}
