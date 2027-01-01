import type { SessionConfigOption, SessionConfigSelectOption, SessionModeState } from '@agentclientprotocol/sdk';

import type { AgentOptions, Permission } from '../../protocol/commands.ts';
import type { ModelChoice } from '../contract.ts';
import { trouble, type Profile } from './profile.ts';

/** Model, effort and mode as a session offers them. */

export interface Setting {
  /** Null: the older way, `session/set_mode`. */
  configId: string | null;
  now: string;
  offers: { value: string; name: string; note?: string; maker?: string }[];
}
/** `leave`: what it may do unasked, where that is no matter of its mode (`Profile.leaves`). */
export interface Settings { model?: Setting; effort?: Setting; mode?: Setting; leave?: Setting }

interface Told { configOptions?: SessionConfigOption[] | null; modes?: SessionModeState | null }

const categories = { model: 'model', effort: 'thought_level', mode: 'mode', leave: 'permissions' } as const;

/** Reads what a session says about itself. What it does not speak of stays as it was. */
export function settingsOf(told: Told, before: Settings = {}): Settings {
  const settings: Settings = { ...before };
  if (told.modes) {
    const offers = told.modes.availableModes.map(({ id, name }) => ({ value: id, name }));
    settings.mode = { configId: null, now: told.modes.currentModeId, offers };
  }
  if (!told.configOptions) return settings;
  // The list is always whole: an effort that is not in it is gone.
  delete settings.model;
  delete settings.effort;
  delete settings.leave;
  if (settings.mode?.configId) delete settings.mode;
  for (const [what, category] of Object.entries(categories) as [keyof Settings, string][]) {
    const option = told.configOptions.find((one) => one.category === category && one.type === 'select');
    if (option?.type !== 'select') continue;
    const flat = option.options.flatMap((one): (SessionConfigSelectOption & { maker?: string })[] => ('options' in one ? one.options.map((each) => ({ ...each, maker: one.name.replace(/^Default \/ /, '') })) : [one]));
    const offers = flat.map(({ value, name, description, maker = /^([^/]*[^/\s])\s*\/\s*\S/.exec(name)?.[1] }) => ({ value, name, ...(description && { note: description }), ...(maker && { maker }) }));
    settings[what] = { configId: option.id, now: option.currentValue, offers };
  }
  return settings;
}

/** Some agents offer "as the model likes it" as an effort of its own. */
const isNoEffort = (value: string) => value === '' || value === 'default';
export const effortsOf = (setting: Setting | undefined) => (setting?.offers ?? []).map((one) => one.value).filter((value) => !isNoEffort(value));

/** The mode for planning of an agent nobody knows. */
export const planOf = (mode: Setting | undefined) => mode?.offers.find((one) => /^plan\b/i.test(one.value) || /^plan\b/i.test(one.name))?.value;

/** Behind the fence an agent is let do everything. */
export const modeNamed = ({ modes }: Profile, permission: Permission) => modes[permission === 'fenced' ? 'free' : permission];

/** The mode for a permission. Null: the agent has none for it, and nothing has to be set. */
export function modeFor(permission: Permission, mode: Setting | undefined, profile: Profile, first: string | undefined): string | null {
  const wanted = modeNamed(profile, permission);
  if (wanted !== undefined) {
    if (mode?.offers.some((one) => one.value === wanted)) return wanted;
    throw trouble('no-permission', `${profile.label} does not offer the mode "${wanted}" here, which the chosen permission needs.`);
  }
  const plan = planOf(mode);
  if (permission === 'plan' && plan) return plan;
  if (!(profile.abilities.permissions.includes(permission) || (permission === 'fenced' && profile.abilities.fence)) || permission === 'plan') {
    throw trouble('no-permission', `${profile.label} has nothing for the chosen permission.`);
  }
  // A session that was taken up while it planned does not say what came before.
  return first ?? (mode && mode.now === plan ? (mode.offers.find((one) => one.value !== plan)?.value ?? null) : null);
}

export type Setter = (setting: Setting, value: string) => Promise<Settings>;

/**
 * Model, then effort, then mode, then leave, each only if it differs. Each answer holds the whole new state, since a model brings its own efforts.
 * `first` is what the agent had when the session was new: null in the options goes back to it.
 */
export async function settle(settings: Settings, options: AgentOptions, first: Settings, profile: Profile, set: Setter): Promise<Settings> {
  let now = settings;
  const model = options.model ?? first.model?.now;
  if (model !== undefined && now.model?.now !== model) {
    if (!now.model?.offers.some((one) => one.value === model)) throw trouble('no-model', `${profile.label} does not offer the model ${model}.`);
    for (let tries = 0; tries < 2 && now.model && now.model.now !== model; tries++) now = await set(now.model, model);
    if (now.model && now.model.now !== model) throw trouble('other-model', `${profile.label} does not take the model ${model} and stays with ${now.model.now}. Nothing was sent.`);
  }
  const effort = options.effort ?? now.effort?.offers.find((one) => isNoEffort(one.value))?.value ?? (options.model ? undefined : first.effort?.now);
  // An effort this model does not have is left out.
  if (now.effort && effort !== undefined && now.effort.now !== effort && now.effort.offers.some((one) => one.value === effort)) now = await set(now.effort, effort);
  const mode = modeFor(options.permission, now.mode, profile, first.mode?.now);
  if (now.mode && mode !== null && now.mode.now !== mode) now = await set(now.mode, mode);
  const leave = profile.leaves?.[options.permission] ?? profile.leaves?.otherwise;
  if (leave !== undefined && (now.leave?.now ?? profile.leaves!.otherwise) !== leave) {
    if (!now.leave?.offers.some((one) => one.value === leave)) throw trouble('no-permission', `${profile.label} does not offer the mode "${leave}" here, which the chosen permission needs.`);
    now = await set(now.leave, leave);
  }
  return now;
}

/** From the weakest to the strongest. */
const efforts = ['none', 'minimal', 'extra-low', 'low', 'medium', 'high', 'xhigh', 'max'];
const pair = new RegExp(`^(.+?)-(${efforts.join('|')})$`);

/** A model that its agent names together with its effort. */
export function pairOf(name: string): { id: string; effort?: string } {
  const [, id = name, effort] = pair.exec(name) ?? [];
  return { id, ...(effort && { effort }) };
}

/**
 * The models that a program prints, one a line: an id, and behind a tab its name. A line for each effort of a model is one model with these
 * efforts, for in a session the two are set apart.
 */
export function modelsIn(said: string): ModelChoice[] {
  const models = new Map<string, ModelChoice & { efforts: string[] }>();
  for (const line of said.split('\n')) {
    const [, printed, name = printed] = /^([\w./:-]+)(?:\t(.*\S))?\s*$/.exec(line) ?? [];
    if (!printed) continue;
    const { id, effort } = pairOf(printed);
    // The name says it too, as in "Flash (Extra high)".
    const label = effort ? name!.replace(new RegExp(`[\\s(-]*${{ xhigh: '(?:x|extra)[ -]?high', 'extra-low': 'extra[ -]?low' }[effort] ?? effort}\\)?$`, 'i'), '') : name!;
    const model = models.get(id) ?? { id, label, efforts: [], defaultEffort: null, fast: false, context: null, rank: 0 };
    if (effort) model.efforts.push(effort);
    models.set(id, model);
  }
  // `agy` prints them in no order, and the slider and the climbing go by it.
  for (const model of models.values()) model.efforts.sort((one, other) => efforts.indexOf(one) - efforts.indexOf(other));
  return [...models.values()];
}

/** Every model with its efforts, by choosing one after the other in a session nobody uses. */
export async function choicesOf(settings: Settings, set: Setter): Promise<ModelChoice[]> {
  const choices: ModelChoice[] = [];
  let now = settings;
  for (const { value, name, note, maker } of settings.model?.offers ?? []) {
    if (now.model && now.model.now !== value) now = await set(now.model, value);
    const standing = now.effort?.now;
    choices.push({
      id: value, label: name, ...(note && { note }), ...(maker && { maker }), ...(value === settings.model?.now && { isStandard: true }), efforts: effortsOf(now.effort),
      defaultEffort: standing === undefined || isNoEffort(standing) ? null : standing,
      // The protocol tells neither what a model costs nor how much it holds.
      fast: false, context: null, rank: 0,
    });
  }
  return choices;
}
