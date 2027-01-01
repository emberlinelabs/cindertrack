import { ownAccount, type Account } from '../../protocol/accounts.ts';
import type { AgentOptions } from '../../protocol/commands.ts';
import { stepsFor } from '../../protocol/efforts.ts';
import { agentsIn, type Agent, type Preset, type PresetAgent } from '../../protocol/services.ts';
import { facts, t, type WordKey } from '../words/words.ts';

export type Model = Agent['models'][number];
/** The accounts one can choose among: none as long as there is only one. */
export const accountsIn = (agent: Agent | undefined): Account[] => (agent?.accounts && agent.accounts.length > 1 ? agent.accounts : []);
export const accountWord = ({ name }: Account): string => name ?? t('settings.agent.accounts.own');
/** The one a chat works with; undefined also for one that is not there any more. */
export const accountOf = (agent: Agent | undefined, { account = ownAccount }: Pick<AgentOptions, 'account'>): Account | undefined => accountsIn(agent).find(({ id }) => id === account);
/** The agent as it is for a chat with this account: whether that one is signed in, and how it can be. */
export function withAccount(agent: Agent | undefined, options: Pick<AgentOptions, 'account'>): Agent | undefined {
  const its = accountOf(agent, options);
  if (!agent || !its) return agent;
  return { ...agent, signedIn: its.signedIn, account: its.account, toDo: its.signedIn === false && agent.signIn ? { command: agent.signIn } : null, start: { ...agent.start, account: its.id } };
}
/** What is chosen for a chat. `options`: with all else a preset says. */
export type Chosen = { adapter: string; model: string | null; options?: Pick<AgentOptions, 'effort' | 'permission' | 'fast'> };
export const isSame = (a: Chosen, b: Chosen) => a.adapter === b.adapter && a.model === b.model;

const efforts = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
/** An agent may have a step nobody knew of: then it says its own name. Some call `off` "none". */
export const effortWord = (effort: string): string => (effort === 'none' ? t('box.efforts.off') : efforts.has(effort) ? t(`box.efforts.${effort}` as WordKey) : effort);
export const modelOf = (agent: Agent | undefined, model: string | null) => agent?.models.find(({ id }) => id === model);
/** The model that answers: the chosen one, or without a choice the one the agent names as its standard. */
export const runsOf = (agent: Agent | undefined, model: string | null) => modelOf(agent, model) ?? (model === null ? agent?.models.find(({ isStandard }) => isStandard) : undefined);
/** Its name without that of its maker, which stands as a heading. */
export const nameOf = ({ label, maker }: Pick<Model, 'label' | 'maker'>): string => (maker && label.startsWith(maker) && label.slice(maker.length).replace(/^\s*\/\s*/, '')) || label;
/** "Opus" and "5.6". Where the agent has another Opus, or the number is all that tells them apart, it stays whole. */
export function partsOf(agent: Agent, model: Model): [name: string, version: string] {
  const split = (one: Model) => /^(.*\S)\s+(v?\d[\d.]*)$/i.exec(nameOf(one));
  const [, name, version] = split(model) ?? [];
  return !name || agent.models.some((one) => one.id !== model.id && split(one)?.[1] === name) ? [nameOf(model), ''] : [name, version!];
}
/** What stands before the words in the name of each chat. */
export const nameOfChosen = ({ adapter, model }: Chosen, agents: Agent[]): string => {
  const agent = agents.find(({ id }) => id === adapter);
  const its = modelOf(agent, model);
  return (its ? nameOf(its) : model) ?? agent?.label ?? adapter;
};
/** What a preset begins with, in a line; `isShort`: its agent stands beside it. Of several agents only their models. */
export function saysOf({ others = [], ...first }: PresetAgent & Pick<Preset, 'others'>, agents: Agent[], isShort = false): string {
  if (others.length > 0) return facts(...agentsIn({ ...first, others }).map((one) => nameOfChosen(one, agents)));
  const { adapter, model, effort, permission } = first;
  const agent = agents.find(({ id }) => id === adapter);
  const its = modelOf(agent, model);
  return facts(!isShort && (agent?.label ?? adapter), its ? nameOf(its) : model, effort !== null && effortWord(effort), t(`box.permissions.${permission}`));
}

/** In the last third of its agent's price classes, where there is more than one; nothing is said of one the person has named, for nobody knows its price. */
export function isDear({ models }: Agent, model: Model): boolean {
  const ranks = [...new Set(models.filter(({ own }) => !own).map(({ rank }) => rank))].sort((a, b) => a - b);
  const at = ranks.indexOf(model.rank);
  return !model.own && ranks.length > 1 && (at === ranks.length - 1 || at >= (2 * ranks.length) / 3);
}

/** Where nobody knows which model answers, only what all of them can do is offered. */
export function effortsOf(agent: Agent | undefined, model: string | null): readonly string[] {
  if (!agent) return [];
  const chosen = runsOf(agent, model);
  if (chosen) return chosen.efforts;
  const [first, ...rest] = agent.models.filter(({ own }) => !own);
  return first?.efforts.filter((effort) => rest.every((one) => one.efforts.includes(effort))) ?? [];
}
/** Where the slider can stand, from little to much. Null: what the model takes by itself, where nobody knows which step that is; without it there would be no way back to it. */
export function stopsOf(agent: Agent | undefined, model: string | null): (string | null)[] {
  const steps = effortsOf(agent, model);
  const stops = steps.length > 0 && !runsOf(agent, model)?.defaultEffort ? [null, ...steps] : [...steps];
  return stops.length > 1 ? stops : [];
}
/** What another model of this agent does with the effort: it climbs by its own steps, or keeps the one that was chosen where it has it. */
export function effortFor(options: Pick<AgentOptions, 'effort' | 'climbs'>, agent: Agent | undefined, model: string | null): Partial<AgentOptions> {
  const its = runsOf(agent, model);
  if (!options.climbs) return options.effort && its && !its.efforts.includes(options.effort) ? { effort: null } : {};
  const climbs = its ? stepsFor(its, options.climbs.at(-1)!) : [];
  if (climbs.length === 0) return { effort: null, climbs: undefined };
  return { effort: climbs.find((effort) => effort === options.effort) ?? climbs[0]!, climbs };
}
