import type { AgentOptions, Permission } from '../../protocol/commands.ts';
import type { Way } from '../../protocol/goals.ts';
import { agentsIn, type Agent, type Preset, type PresetAgent } from '../../protocol/services.ts';
import type { Answer } from '../agent-tools/tools.ts';
import { Refused } from '../goals/states.ts';
import { goneOf } from '../presets.ts';

/** Whether one more helper of this provider may begin beside those `atWork`, each by its provider. */
export function hasPlace({ how, providers, atOnce }: Way['delegation'], adapter: string, atWork: string[]): boolean {
  const own = how === 'chosen' ? providers.find((one) => one.adapter === adapter)?.atOnce : undefined;
  return (atOnce === null || atWork.length < atOnce) && (own === undefined || atWork.filter((one) => one === adapter).length < own);
}

export interface Order {
  /** Off is read as `same`: then a person asked for it, and no agent. */
  delegation: Way['delegation'];
  parent: { adapter: string; permission: Permission; model?: string | null; effort?: string | null; climbs?: string[] };
  agents: Agent[];
  wish: { provider?: string; model?: string; effort?: string };
  /** A reader or breaker: better one of another provider, which does not share the maker's blind spots. */
  isCheck: boolean;
}

/** How far each lets an agent go. */
export const reach: Record<Permission, number> = { read: 0, plan: 0, ask: 1, edits: 2, fenced: 2.5, auto: 3, free: 4 };

/** In these an agent goes on by itself with what is safe, and calling a helper is, for it gets no wider mode. */
export const asksNot: ReadonlySet<Permission> = new Set(['fenced', 'auto', 'free']);

export const narrower = (one: Permission, other: Permission): Permission => (reach[other] < reach[one] ? other : one);

/** Whether an agent in the first mode may do things that one in the second would have to ask for. */
export const isWider = (one: Permission, other: Permission): boolean => reach[one] > reach[other];

/** This mode, or the widest of `has` that goes no further; null: there is none. */
export function modeFor(wanted: Permission, has: readonly Permission[]): Permission | null {
  if (has.includes(wanted)) return wanted;
  return has.filter((one) => reach[one] <= reach[wanted]).sort((a, b) => reach[b] - reach[a])[0] ?? null;
}

const refuse = (text: string): never => {
  throw new Refused('helper-choice', `${text} Nothing was begun.`);
};
export const isNamed = (name: string, { id, label }: { id: string; label: string }) => [id, label].some((one) => one.toLowerCase() === name.trim().toLowerCase());
const isUsable = (agent: Agent | undefined) => agent !== undefined && agent.installed && !agent.barred && agent.signedIn !== false;

/** One that names what is not there any more is not used silently. Of an agent that may not help here `choose` says so. */
export function insistOn(preset: PresetAgent & Pick<Preset, 'name'>, agents: Agent[]): void {
  const its = agents.find(({ id }) => id === preset.adapter);
  const gone = its && goneOf(preset, its);
  const whatElse = 'The person has to mend it in the settings. Name provider and model yourself, or give the helper another name.';
  if (gone === 'model') refuse(`The preset "${preset.name}" names a model that is not there any more. ${whatElse}`);
  if (gone) refuse(`The preset "${preset.name}" does not fit its agent any more. ${whatElse}`);
}

/** Which agent does the work, with which options. It refuses before anything is made, and says what would be allowed. */
export function choose({ delegation, parent, agents, wish, isCheck }: Order): { adapter: string; options: AgentOptions } {
  const isAny = delegation.how === 'any' && wish.provider !== undefined;
  const allowed = delegation.how === 'chosen' ? delegation.providers : isAny ? agents.map(({ id }) => ({ adapter: id, upTo: null })) : [{ adapter: parent.adapter, upTo: null }];
  const agentOf = (id: string) => agents.find((one) => one.id === id);
  const names = allowed.map(({ adapter, upTo }) => (upTo === null ? adapter : `${adapter} (up to ${upTo})`)).join(', ');

  const named = wish.provider;
  const others = allowed.filter(({ adapter }) => adapter !== parent.adapter);
  const own = allowed.find(({ adapter }) => adapter === parent.adapter);
  const usable = (some: typeof allowed) => some.find(({ adapter }) => isUsable(agentOf(adapter)));
  const taken = named !== undefined
    ? allowed.find(({ adapter }) => isNamed(named, agentOf(adapter) ?? { id: adapter, label: adapter }))
    : ((isCheck ? usable(others) : undefined) ?? own ?? usable(others) ?? others[0]);
  if (!taken && isAny) return refuse(`There is no agent "${named}". helper_look with agents "all" names them.`);
  if (!taken) return refuse(named === undefined ? 'No provider is allowed to help.' : `The provider "${named}" is not allowed for helpers. Allowed: ${names}.`);

  const agent = agentOf(taken.adapter);
  if (!agent) return refuse(`The agent "${taken.adapter}" is not there any more.`);
  if (!agent.installed) return refuse(`${agent.label} is not installed on this computer.`);
  if (agent.barred) return refuse(`${agent.label} does not work in this project, which lies on another computer: it could not be kept from the files of this one.`);
  if (agent.signedIn === false) {
    const { command, address } = agent.toDo ?? {};
    return refuse(`${agent.label} is not signed in${command || address ? `; the person can do that with: ${command ?? address}` : ''}.`);
  }
  const permission = modeFor(parent.permission, agent.abilities.permissions);
  if (!permission) return refuse(`This chat only plans or reads, and ${agent.label} has no such mode.`);
  const its = modelOf(agent, taken.upTo, wish);
  // What the person chose for the chat holds for whoever works for it in the same way. Where a goal climbs, its step is no choice of theirs.
  const { effort, climbs } = parent;
  const isAlike = agent.id === parent.adapter && wish.model === undefined && wish.effort === undefined && its.model === parent.model;
  if (isAlike && effort && !climbs && effortsOf(agent.models, its.model).includes(effort)) its.effort = effort;
  return { adapter: agent.id, options: { ...its, permission, fast: false } };
}

/** One agent of a preset begins as it says, and goes no further than the parent may. */
export const orderOf = ({ adapter, model, effort, permission }: PresetAgent, order: Omit<Order, 'wish'>): Order => ({
  ...order, parent: { adapter: order.parent.adapter, permission: narrower(order.parent.permission, permission) }, wish: { provider: adapter, ...(model !== null && { model }), ...(effort !== null && { effort }) },
});

/** Whether all its agents would begin now, without a question to the person. */
export function canBegin(preset: Preset, order: Omit<Order, 'wish'>): boolean {
  try {
    for (const one of agentsIn(preset)) {
      insistOn({ ...one, name: preset.name }, order.agents);
      choose(orderOf(one, order));
    }
    return true;
  } catch (error) {
    if (error instanceof Refused) return false;
    throw error;
  }
}

/** Those no dearer than the cap; null: the cap itself is not there any more. */
function modelsUpTo(models: Agent['models'], cap: string | null): Agent['models'] | null {
  const dearest = models.find(({ id }) => id === cap);
  if (cap !== null && models.length > 0 && !dearest) return null;
  return dearest ? models.filter(({ rank }) => rank <= dearest.rank) : models;
}

/** Of a model that is not in the list, such as the one an agent takes by itself: all there are. */
const effortsOf = (models: Agent['models'], model: string | null): string[] => models.find(({ id }) => id === model)?.efforts ?? [...new Set(models.flatMap((one) => one.efforts))];

function modelOf({ label, models, start }: Agent,cap: string | null, wish: Order['wish']): Pick<AgentOptions, 'model' | 'effort'> {
  const allowed = modelsUpTo(models, cap);
  if (!allowed) return refuse(`The dearest model allowed of ${label}, "${cap}", is not there any more. The person has to choose another in the settings.`);
  const names = `Allowed: ${allowed.map(({ id }) => id).join(', ') || cap}.`;

  let model = start.model;
  if (wish.model !== undefined) {
    const { model: named } = wish;
    // Its short name before its full one ("opus" runs as "claude-opus-5-6"): another may run as what this one is called.
    const its = models.find((one) => isNamed(named, one)) ?? models.find(({ runsAs, label: name }) => runsAs !== undefined && isNamed(named, { id: runsAs, label: name }));
    if (models.length > 0 && !its) return refuse(`${label} has no model "${named}". ${names}`);
    // Without a list only the cap itself is known to keep it.
    if (its ? !allowed.includes(its) : cap !== null && named !== cap) return refuse(`The model "${named}" is dearer than the person allows, or nobody can tell. ${names}`);
    model = its?.id ?? named;
  } else if (cap !== null && !allowed.some(({ id }) => id === start.model)) model = cap;

  const efforts = effortsOf(models, model);
  if (wish.effort !== undefined && models.length > 0 && !efforts.includes(wish.effort)) return refuse(`${model ?? label} has no effort "${wish.effort}". There are: ${efforts.join(', ') || 'none'}.`);
  return { model, effort: wish.effort ?? (model === start.model ? (start.climbs?.at(-1) ?? start.effort) : null) };
}

/** Of each agent where all are named: some have hundreds, and the caller pays for every line. */
const mostModels = 20;

/** Those that can begin now, with their models as `helper_start` takes them. `wanted`: one of them, or "all". */
export function namesOf(agents: Agent[], allowed: Way['delegation']['providers'], wanted: string): Answer {
  const its = agents.filter(isUsable);
  const isAll = wanted.toLowerCase() === 'all';
  const some = isAll ? its : its.filter((one) => isNamed(wanted, one));
  if (some.length === 0) return { ok: false, text: isAll ? 'No agent can help here now.' : `"${wanted}" cannot help here now. There are: ${its.map(({ id }) => id).join(', ') || 'none'}.` };
  const most = isAll ? mostModels : Infinity;
  const text = some.map(({ id, models }) => {
    const known = modelsUpTo(models, allowed.find(({ adapter }) => adapter === id)?.upTo ?? null) ?? [];
    const lines = known.slice(0, most).map((model) => `- ${[model.id, model.efforts.join(', ')].filter(Boolean).join(': ')}`);
    return [`provider "${id}"${known.length === 0 ? ', whose models nobody can tell' : ''}`, ...lines, ...(known.length > most ? [`… ${known.length - most} more: ask for "${id}" alone`] : [])].join('\n');
  });
  return { ok: true, text: text.join('\n\n') };
}
