import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { OwnAgent } from '../adapters/acp/profiles/own.ts';
import type { Adapter, Found } from '../adapters/contract.ts';
import { adapterIds, adapterOf, byCard, idOfOwnCard } from '../adapters/index.ts';
import { readCard, type Card } from '../adapters/lines/card.ts';
import { noticesOf } from '../adapters/notices.ts';
import type { Places } from '../adapters/places.ts';
import { tryAgent } from '../adapters/try.ts';
import { ownAccount } from '../protocol/accounts.ts';
import { machineOf } from '../protocol/machines.ts';
import type { BroughtAgent } from '../protocol/agent-files.ts';
import { AgentOptionsSchema, type AgentOptions, type Permission, type StartInput } from '../protocol/commands.ts';
import {
  AgentsSchema, AgentStartWishSchema, CardWishSchema, LookAgainWishSchema, OwnAgentWishSchema, installsHere, signInCommand, signsOutHere, type Agent, type AgentCommand, type AgentModel, type Agents, type CardTried,
} from '../protocol/services.ts';
import { forAgent, stepsFor } from '../protocol/efforts.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Accounts } from './accounts.ts';
import type { OwnCards } from './cards/cards.ts';
import { check, type Route } from './http.ts';
import { ownModelsOn } from './own-models.ts';
import { presetsOn } from './presets.ts';
import { Refusal } from './refusal.ts';
import { settingsOn } from './settings.ts';
import type { Chat } from './store/chats.ts';
import type { Store } from './store/open.ts';

/** What an agent said of itself. Kept over a restart, so that a page has something to show at once. */
type Facts = Pick<Agent, 'state' | 'trouble' | 'at' | 'installed' | 'version' | 'signedIn' | 'account' | 'isFree' | 'toDo' | 'models'> & { /** Where its program lies, and which file that is. */ path: string | null; stamp: string | null };

const unknown: Facts = { state: 'looking', trouble: null, at: null, installed: false, version: null, signedIn: null, account: null, toDo: null, models: [], path: null, stamp: null };
const FactsSchema = AgentsSchema.shape.agents.element.pick({ state: true, trouble: true, at: true, installed: true, version: true, signedIn: true, account: true, isFree: true, toDo: true, models: true }).extend({ path: z.string().nullable().default(null), stamp: z.string().nullable().default(null) });

const isAbsent = ({ state, installed }: Facts): boolean => state === 'known' && !installed;
/** Another file, or the same one changed: the program was replaced. Null: there is none. */
function stampOf(file: string | null): string | null {
  const found = file === null ? null : statSync(file, { throwIfNoEntry: false });
  return found ? `${found.ino} ${found.size} ${found.mtimeMs}` : null;
}

const minute = 60_000;
/**
 * How old an answer may be before it is asked for again. To ask an agent starts its program, some with half a gigabyte and seconds of work: so a
 * page that is opened asks nobody within the hour. One that is not here costs nothing to look for. Who opens the choice of agents looks closer (`glance`).
 */
const freshFor = { there: 60 * minute, absent: minute, commands: 10 * minute };

export interface AgentsPorts {
  store: Store;
  /** Those the person has added by a card. */
  cards: OwnCards;
  /** The person's shell environment, with what was set for this agent. */
  environment(of: { agent: string; project?: string; account?: string }): NodeJS.ProcessEnv;
  /** Several accounts with one agent. Left out: there are none. */
  accounts?: Pick<Accounts, 'told' | 'look' | 'isUnheard' | 'settled'>;
  /** Looks again where the person's shell finds programs. An installer tells that to the shell, and not to us, who have run since before. */
  newPlaces?(): Promise<void>;
  /** Whether the person agreed to what the project brings along for this agent. Without that it is not even asked there for its commands. */
  letsLoad?(projectId: string, agent: string): boolean;
  /** Agents work only in the mode that asks before every command. */
  onlyAsk?: boolean;
  now(): number;
  news(...topics: Topic[]): void;
  /** For tests. */
  adapters?: { ids(): string[]; of(id: string, own: OwnAgent[], cards: Card[]): Promise<Adapter> };
  /** Which build of CinderTrack this is. */
  build?: string;
  /** How long somebody waits for an agent before it counts as slow. What it says later still counts. */
  limitMs?: number;
  /** How long the one turn may take with which a card is tried. */
  tryMs?: number;
}

/** The setting with what new chats of an agent begin with, for a project or for all. */
export const startName = (id: string) => `start:${id}`;
/** The chat a person last began in a project, and with which model and effort each agent was begun there last. */
const LastSchema = z.object({ chatId: z.string(), adapter: z.string(), of: z.record(z.string(), AgentOptionsSchema.pick({ model: true, effort: true, climbs: true })) });
const lastName = 'last-begun';

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
const asksFirst = new Set<Permission>(['ask', 'read', 'plan']);
/** The same agent without the modes in which it does something unasked. */
function askingFirst(adapter: Adapter): Adapter {
  const left = () => adapter.abilities.permissions.filter((mode) => asksFirst.has(mode));
  if (left().length === 0) throw new Refusal(409, 'cannot', `${adapter.label} cannot ask before it does something. Whoever let you in here wants agents that do.`);
  // Read anew each time: some learn what they can do only from the answers of their program.
  return Object.create(adapter, { abilities: { get: () => ({ ...adapter.abilities, permissions: left() }) } }) as Adapter;
}

/** The same agent in a project on another computer that is reached over ssh alone. A fence, an agent of the person's own and its program in a terminal all work on this one. */
function overThere(adapter: Adapter): Adapter {
  const left = () => {
    const { beginsAs: _, sharesTerminal: __, copyInTerminal: ___, fence: ____, permissions, ...abilities } = adapter.abilities;
    return { ...abilities, permissions: permissions.filter((mode) => mode !== 'fenced') };
  };
  return Object.create(adapter, { abilities: { get: left } }) as Adapter;
}

/** What agents there are, asked side by side: none waits for another. */
export function createAgents({ store, cards, environment, accounts, newPlaces, letsLoad = () => false, onlyAsk = false, now, news, adapters = { ids: adapterIds, of: adapterOf }, limitMs = 15_000, tryMs, build = path.basename(import.meta.dirname) }: AgentsPorts) {
  const { settings } = store;
  const presets = presetsOn(store, () => news('agents'));
  const ownModels = ownModelsOn(store, () => news('agents'));
  const facts = new Map<string, Facts>(Object.entries((settings.get('all', 'agents') ?? {}) as object).flatMap(([id, kept]) => {
    const read = FactsSchema.safeParse(kept);
    return read.success ? [[id, read.data]] : [];
  }));
  // Another build may read more out of the same answer: what the one before has kept stands until each is asked again.
  if (settings.get('all', 'agents-heard-by') !== build) {
    for (const [id, kept] of facts) facts.set(id, { ...kept, at: null });
    store.inOne(() => {
      settings.set('all', 'agents', Object.fromEntries(facts));
      settings.set('all', 'agents-heard-by', build);
    });
  }
  /** The round of asking that counts for each agent. */
  const asking = new Map<string, symbol>();
  /** Those somebody waits for: the person had them looked at again. */
  const awaited = new Set<string>();
  const timers = new Set<NodeJS.Timeout>();
  const loaded = new Map<string, Promise<Adapter>>();
  /** Cards that are having their turn. */
  const trying = new Set<string>();
  const commands = new Map<string, { at: number; list: Promise<AgentCommand[]> }>();
  const brought = new Map<string, { at: number; list: Promise<BroughtAgent[]> }>();
  /** What came of fetching what an agent needs; not there: nobody has tried, or it came. */
  const libraries = new Map<string, { state: 'fetching' | 'failed'; trouble: string | null }>();
  let isClosed = false;

  const limited = (adapter: Adapter) => (onlyAsk ? askingFirst(adapter) : adapter);
  const own = (): OwnAgent[] => (settings.get('all', 'own-agents') ?? []) as OwnAgent[];
  const ownOf = (id: string) => own().find(({ name }) => id === `acp:${name}`);
  const ids = () => [...adapters.ids(), ...own().map(({ name }) => `acp:${name}`), ...cards.list().map(({ name }) => idOfOwnCard(name))];
  /** Nobody has run an untried agent here. It is not started before the person asks for it, and until then it is not one to begin a chat with. */
  const met = () => new Set((settings.get('all', 'agents-met') ?? []) as string[]);
  const isKnownHere = ({ id, untried }: Pick<Adapter, 'id' | 'untried'>) => !untried || cards.of(id) !== undefined || met().has(id);

  /** What stands before a command in a line of a terminal, so that it runs with this account; the person sees it. What only gives commands of the agent their home back, and what only we read, is left out. */
  function setFor({ account, ...its }: { agent: string; project?: string; account: string }): string[] {
    const all = environment(its);
    const set = Object.entries(environment({ ...its, account })).filter(([name, value]) => value !== undefined && value !== all[name] && !['ZDOTDIR', 'BASH_ENV'].includes(name) && !name.startsWith('CINDERTRACK_'));
    return set.length > 0 ? ['env', ...set.map(([name, value]) => `${name}=${quoted(value!)}`)] : [];
  }

  /** One for each agent, for as long as we live: some learn what they can do from the answers of their program. */
  function adapterFor(id: string): Promise<Adapter> {
    const known = loaded.get(id);
    if (known) return known;
    const fresh = adapters.of(id, own(), cards.list()).then(limited);
    loaded.set(id, fresh);
    fresh.catch(() => loaded.delete(id));
    return fresh;
  }

  function set(id: string, part: Partial<Facts>): void {
    const before = facts.get(id) ?? unknown;
    const next = { ...before, ...part };
    facts.set(id, next);
    settings.set('all', 'agents', Object.fromEntries(facts));
    if (!isDeepStrictEqual({ ...before, at: 0 }, { ...next, at: 0 })) news('agents');
  }

  function isDue(id: string): boolean {
    const known = facts.get(id);
    if (!known?.at || known.state === 'looking') return true;
    return now() - known.at >= (isAbsent(known) ? freshFor.absent : freshFor.there);
  }

  /** Who waits hears of the end also when nothing is new. */
  function endWait(id: string): void {
    if (awaited.delete(id) && !isClosed) news('agents');
  }

  /** `anew`: also when it was asked and has not answered yet, for that answer may be from before the press. Only who waits already waits on. */
  function ask(id: string, anew: boolean): void {
    if (isClosed || (asking.has(id) && (!anew || awaited.has(id)))) return;
    if (anew) awaited.add(id);
    const round = Symbol(id);
    asking.set(id, round);
    const counts = () => !isClosed && asking.get(id) === round;
    const unkept = (error: unknown) => console.error(`What was found out about the agent ${id} could not be kept:`, error);
    const timer = setTimeout(() => {
      if (!counts()) return;
      try {
        set(id, { state: 'slow', trouble: null, at: now() });
      } catch (error) {
        unkept(error);
      }
      endWait(id);
    }, limitMs);
    timers.add(timer);
    void look(id, counts, anew)
      .catch((error: Error) => {
        if (counts()) set(id, { state: 'broken', trouble: error.message.slice(0, 500), at: now() });
      })
      .catch(unkept)
      .finally(() => {
        clearTimeout(timer);
        timers.delete(timer);
        if (asking.get(id) !== round) return;
        asking.delete(id);
        endWait(id);
      });
  }

  /** Nobody waits for it: whether one of them answers says nothing about the agent. */
  const lookAtAccounts = async (adapter: Adapter): Promise<void> =>
    accounts?.look(adapter, environment({ agent: adapter.id })).catch((error) => console.error(`Another account of the agent ${adapter.id} could not be asked how it stands:`, error));

  async function look(id: string, counts: () => boolean, anew: boolean): Promise<void> {
    const adapter = await adapterFor(id);
    if (anew) adapter.forgetModels?.();
    const isBrief = !isKnownHere(adapter);
    const { installed, version, path, signedIn, account = null, isFree, toDo }: Found = await adapter.find(environment({ agent: id }), isBrief);
    if (!counts()) return;
    const found = { installed, version, path, stamp: stampOf(path), signedIn, account, ...(isFree && { isFree }), toDo, trouble: null, at: now() };
    const isLacking = adapter.library?.isThere() === false;
    if (!installed || isBrief || isLacking) return set(id, { ...found, state: 'known', models: [] });
    // Said at once: its models may take a while.
    set(id, found);
    const others = lookAtAccounts(adapter);
    let models: AgentModel[];
    try {
      // Where the person's own sign-in is missing, any other account knows them too.
      const account = signedIn === false ? (await others, accounts?.told(id, found)?.find((one) => one.signedIn === true)?.id) : undefined;
      models = (await adapter.models(environment({ agent: id, account }))).map((model) => ({ ...model, efforts: [...model.efforts] }));
    } catch (error) {
      // Without a sign-in few agents tell their models, and that it is missing is said already.
      if (signedIn !== false) throw error;
      models = [];
    }
    if (counts()) set(id, { state: 'known', trouble: null, models, at: now() });
  }

  /** Somebody has the agents before them: one that came, went or was replaced is seen by its file, and one that did not answer or lacks a sign-in is asked again. */
  function glance(): void {
    for (const id of ids()) {
      const known = facts.get(id) ?? unknown;
      const isWell = known.state === 'known' && known.signedIn !== false;
      if (isAbsent(known) || (isWell ? stampOf(known.path) !== known.stamp : now() - (known.at ?? 0) >= minute)) ask(id, false);
    }
  }

  /** Fetches the code of its maker that an agent needs, once somebody has chosen it. Then the agent is asked anew. */
  async function bringLibrary(id: string): Promise<void> {
    const { library } = await adapterFor(id);
    if (!library || library.isThere() || libraries.get(id)?.state === 'fetching') return;
    libraries.set(id, { state: 'fetching', trouble: null });
    news('agents');
    try {
      await library.take(environment({ agent: id }));
      libraries.delete(id);
      ask(id, true);
    } catch (error) {
      libraries.set(id, { state: 'failed', trouble: (error as Error).message.slice(0, 500) });
    }
    news('agents');
  }

  function libraryLine({ id, library }: Adapter): Agent['library'] {
    if (!library || library.isThere()) return undefined;
    return { by: library.by, bytes: library.bytes, ...(libraries.get(id) ?? { state: 'missing', trouble: null }) };
  }

  // ---- What a new chat begins with

  function chosen(id: string, scope: string): Partial<AgentOptions> {
    const read = AgentOptionsSchema.partial().safeParse(settings.get(scope, startName(id)));
    return read.success ? read.data : {};
  }

  function lastIn(projectId: string | null) {
    const read = projectId === null ? null : LastSchema.safeParse(store.settings.get(projectId, lastName));
    return read?.success ? read.data : null;
  }
  function noteBegun(projectId: string, chatId: string, { adapter, options: { model, effort, climbs } }: Pick<Chat, 'adapter' | 'options'>): void {
    const before = lastIn(projectId);
    const next = { chatId, adapter, of: { ...before?.of, [adapter]: { model, effort, ...(climbs && { climbs }) } } };
    if (isDeepStrictEqual(before, next)) return;
    settings.set(projectId, lastName, next);
    if (before?.adapter !== adapter || !isDeepStrictEqual(before.of, next.of)) news('agents');
  }

  function lastOf(adapter: Adapter, models: AgentModel[], projectId: string, its: Partial<AgentOptions>): Agent['last'] {
    const { model, effort, climbs } = startOf(adapter, models, projectId, its);
    return { model, effort, ...(climbs && { climbs }) };
  }
  /** `last`: what it falls back to where the settings name no model. */
  function startOf(adapter: Adapter, models: AgentModel[], projectId: string | null, last?: Partial<AgentOptions>): AgentOptions {
    const start = beginningOf(adapter, models, projectId, last);
    // One that was removed is not chosen any more.
    const { account: _, ...others } = start;
    return accounts?.settled(adapter.id, projectId ?? 'all', others) ?? others;
  }
  function beginningOf({ id, abilities }: Adapter, models: AgentModel[], projectId: string | null, last?: Partial<AgentOptions>): AgentOptions {
    const permission = abilities.permissions.includes('ask') ? 'ask' : abilities.permissions[0]!;
    const set = { ...chosen(id, 'all'), ...(projectId !== null && chosen(id, projectId)) };
    const start: AgentOptions = { model: null, effort: null, permission, fast: false, ...(set.model === undefined && last), ...set };
    // What the agent no longer has is not asked of it.
    const model = models.find((one) => one.id === start.model);
    if (models.length > 0 && start.model !== null && !model) Object.assign(start, { model: null, effort: null, fast: false });
    if (model && start.effort !== null && !model.efforts.includes(start.effort)) start.effort = null;
    if (!abilities.permissions.includes(start.permission)) start.permission = permission;
    if (!abilities.beginsAs) delete start.as;
    // A new chat climbs from the bottom, by the steps this model has now.
    const most = start.climbs?.at(-1) ?? null;
    const mayClimb = start.climbs !== undefined || (start.effort === null && projectId !== null && settingsOn(settings).of(projectId).climbs);
    const steps = mayClimb && model ? stepsFor(model, most ?? set.effort ?? null) : [];
    return steps.length > 0 ? { ...start, effort: steps[0]!, climbs: steps } : { ...forAgent(start), effort: start.climbs ? most : start.effort };
  }

  const isThere = (projectId: string | null): boolean => projectId !== null && machineOf(projectId) !== null;
  const adapterIn = async (id: string, projectId: string | null): Promise<Adapter> => (isThere(projectId) ? overThere(await adapterFor(id)) : adapterFor(id));

  /** `only`: nobody else is asked anything. */
  async function list(projectId: string | null, only?: string[]): Promise<Agents> {
    if (projectId !== null) checkProject(projectId);
    const last = lastIn(projectId);
    const all = ids().filter((id) => !only || only.includes(id));
    for (const id of all) if (isDue(id)) ask(id, false);
    const agents = await Promise.all(all.map(async (id): Promise<Agent[]> => {
      // One whose code cannot even be loaded is not worth the others.
      const adapter = await adapterIn(id, projectId).catch(() => null);
      if (!adapter) return [];
      const { path: _, stamp: __, ...told } = facts.get(id) ?? unknown;
      const known = { ...told, models: ownModels.withOwn(id, told.models) };
      const { permissions, asks, ...abilities } = adapter.abilities;
      const { mark, meters, install, signIn, untried } = adapter;
      if (told.installed && accounts?.isUnheard(id)) void lookAtAccounts(adapter);
      const several = accounts?.told(id, told);
      // It is signed in as long as one of its accounts is. How the person's own stands is told by the first of them.
      const other = told.signedIn === false && several?.find((one) => one.signedIn === true);
      const own = environment({ agent: id });
      const files = adapter.places?.person({ home: own.HOME ?? homedir(), environment: own, project: null });
      return [{
        id, label: adapter.label, own: ownLine(id), ...known, ...(other && { signedIn: true, account: other.account, toDo: null }), accounts: several, ...(awaited.has(id) && { isAsked: true }), library: known.installed ? libraryLine(adapter) : undefined, mark, install, signIn, meters: meters && { week: meters.week, short: meters.short },
        ...(untried && { untried, isMet: isKnownHere(adapter) }), ...(adapter.answerOnce && { canName: true }), notices: noticesOf(adapter, adapter.abilities),
        ...(isThere(projectId) && !abilities.handsOff && { barred: true as const }),
        abilities: { ...abilities, permissions: [...permissions], asks: [...asks] },
        start: startOf(adapter, known.models, projectId), ...(last?.of[id] && { last: lastOf(adapter, known.models, projectId!, last.of[id]) }),
        ...(adapter.forget && { forgetsRules: true }), ...(files?.rules && { hasRules: true }), ...(files?.cloud && { hasCloud: true }),
        chosen: { all: chosen(id, 'all'), project: projectId === null ? null : chosen(id, projectId) },
      }];
    }));
    return { agents: agents.flat(), first: firstOf(agents.flat(), projectId), presets: only ? [] : presets.told(agents.flat()) };
  }

  function ownLine(id: string): Agent['own'] {
    const named = ownOf(id);
    if (named) return { name: named.name, command: named.command };
    const card = cards.of(id);
    return card ? { name: card.name, command: [card.program[0], ...card.begin.map((part) => (typeof part === 'string' ? part : `<${part.put}>`))].join(' '), isCard: true } : null;
  }

  function firstOf(agents: Agent[], projectId: string | null): string | null {
    const there = agents.filter((agent) => agent.installed && agent.isMet !== false && !agent.barred);
    const last = [lastIn(projectId)?.adapter, projectId !== null && store.shown.lastAgent(projectId), store.shown.lastAgent(null)].find((id) => there.some((agent) => agent.id === id));
    return last || (there.find((agent) => agent.signedIn !== false) ?? there[0])?.id || null;
  }

  function checkProject(id: string) {
    const project = store.shown.projects(store.projects.list()).find((one) => one.id === id);
    if (!project) throw new Refusal(404, 'not-found', 'There is no such project.');
    return project;
  }
  function checkAgent(id: string): void {
    if (!ids().includes(id)) throw new Refusal(404, 'no-agent', 'There is no such agent.');
  }

  async function setStart(id: string, { project, ...wish }: z.infer<typeof AgentStartWishSchema>): Promise<void> {
    checkAgent(id);
    if (project !== undefined) checkProject(project);
    const { label, abilities } = await adapterFor(id);
    if (wish.permission && !abilities.permissions.includes(wish.permission)) throw new Refusal(400, 'cannot', `${label} has nothing for the chosen permission.`);
    const scope = project ?? 'all';
    const next = Object.fromEntries(Object.entries({ ...chosen(id, scope), ...wish }).filter(([, value]) => value !== null && value !== undefined));
    settings.set(scope, startName(id), Object.keys(next).length > 0 ? next : null);
    news('agents');
  }

  // ---- Agents of one's own

  async function addOwn(agent: OwnAgent): Promise<string> {
    const id = `acp:${agent.name}`;
    if (ownOf(id)) throw new Refusal(409, 'exists', `There is an agent "${agent.name}" already.`);
    const adapter = await adapters.of(id, [agent], []);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(reject, 2 * limitMs, new Error('It did not answer in time.'));
      timers.add(timer);
    });
    try {
      // It has to begin a session, which is more than being there: a wrong command often starts something that never answers.
      await Promise.race([adapter.models(environment({ agent: id })), late]);
    } catch (error) {
      throw new Refusal(400, 'no-answer', `"${agent.command}" did not answer as an agent does: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
      timers.delete(timer!);
    }
    if (ownOf(id)) throw new Refusal(409, 'exists', `There is an agent "${agent.name}" already.`);
    settings.set('all', 'own-agents', [...own(), agent]);
    loaded.set(id, Promise.resolve(limited(adapter)));
    ask(id, true);
    news('agents');
    return id;
  }

  function removeOwn(name: string): void {
    const id = `acp:${name}`;
    if (!ownOf(id)) throw new Refusal(404, 'no-agent', 'There is no such agent.');
    settings.set('all', 'own-agents', own().filter((one) => one.name !== name));
    forget(id);
    news('agents');
  }

  /** Without `isMeant` the card is only read, and what would be started is told. */
  async function addCard(given: Record<string, unknown>, isMeant: boolean): Promise<CardTried> {
    let card: Card;
    try {
      card = readCard(given);
    } catch (error) {
      throw new Refusal(400, 'bad-card', (error as Error).message);
    }
    const id = idOfOwnCard(card.name);
    const adapter = await byCard(card, id).load();
    const told = { id, label: card.label, program: (await adapter.find(environment({ agent: id }), true)).path, broken: [], notes: [], said: '', kept: false };
    if (!isMeant) return told;
    if (trying.has(id)) throw new Refusal(409, 'busy', `${card.label} is being tried already.`);
    trying.add(id);
    try {
      const { broken, notes, said } = await tryAgent(adapter, environment({ agent: id }), tryMs);
      if (broken.length > 0) return { ...told, broken, notes, said };
      cards.keep(card, given);
      forget(id);
      loaded.set(id, Promise.resolve(limited(adapter)));
      ask(id, true);
      news('agents');
      return { ...told, notes, said, kept: true };
    } finally {
      trying.delete(id);
    }
  }
  function removeCard(name: string): void {
    if (!cards.remove(name)) throw new Refusal(404, 'no-agent', 'There is no such agent.');
    forget(idOfOwnCard(name));
    news('agents');
  }

  function forget(id: string): void {
    loaded.delete(id);
    asking.delete(id);
    awaited.delete(id);
    facts.delete(id);
    settings.set('all', 'agents', Object.fromEntries(facts));
  }

  async function commandsOf(id: string, projectId: string | null): Promise<AgentCommand[]> {
    checkAgent(id);
    const folder = projectId === null || !letsLoad(checkProject(projectId).id, id) ? homedir() : checkProject(projectId).path;
    const adapter = await adapterFor(id);
    if (!adapter.commands || adapter.library?.isThere() === false) return [];
    const key = JSON.stringify([id, folder]);
    const kept = commands.get(key);
    if (kept && now() - kept.at < freshFor.commands) return kept.list;
    const list = adapter.commands(environment({ agent: id, project: projectId ?? undefined }), folder);
    commands.set(key, { at: now(), list });
    return list.catch((error: Error) => {
      commands.delete(key);
      throw new Refusal(502, 'no-answer', `${adapter.label} did not tell its commands: ${error.message}`);
    });
  }

  /** As what a chat can begin by what the program says of itself: for a menu, so one that does not answer has none. */
  async function agentsOf(id: string, projectId: string | null): Promise<BroughtAgent[]> {
    const adapter = await adapterFor(id);
    if (!adapter.agents || facts.get(id)?.installed === false || adapter.library?.isThere() === false) return [];
    const folder = projectId === null || !letsLoad(checkProject(projectId).id, id) ? homedir() : checkProject(projectId).path;
    const key = JSON.stringify([id, folder]);
    const kept = brought.get(key);
    if (kept && now() - kept.at < freshFor.commands) return kept.list;
    const list = adapter.agents(environment({ agent: id, project: projectId ?? undefined }), folder).then((all) => {
      settings.set('all', `brings:${id}`, [...new Map([...bringsOf(id), ...all].map((one) => [one.name, one])).values()]);
      return all;
    }, (error: Error) => {
      brought.delete(key);
      console.error(`${adapter.label} did not tell its agents:`, error);
      return [];
    });
    brought.set(key, { at: now(), list });
    return list;
  }
  /** All it has ever told, for a chat that begins right after a start. One that is gone by then is refused by the program itself. */
  const bringsOf = (id: string) => (settings.get('all', `brings:${id}`) ?? []) as BroughtAgent[];

  const noAgent = () => {
    throw new Refusal(409, 'no-agent', 'No coding agent was found on this computer. Install one, such as Claude Code or Codex, and try again.');
  };
  const listFor = async (projectId: string | null | undefined) => ({ body: await list(projectId ?? null) });
  const routes: Route[] = [
    { method: 'GET', path: '/api/agents', for: 'device', run: ({ query }) => listFor(query.get('project')) },
    {
      method: 'POST',
      path: '/api/agents/look-again',
      for: 'device',
      async run({ body }) {
        const { id } = check(LookAgainWishSchema, body);
        if (id !== undefined) {
          checkAgent(id);
          // One that has only just been put on this computer is looked for, not met.
          if (facts.get(id)?.installed && !met().has(id)) settings.set('all', 'agents-met', [...met(), id]);
          if (facts.get(id)?.installed) void bringLibrary(id);
        }
        await newPlaces?.();
        commands.clear();
        brought.clear();
        for (const one of id === undefined ? ids() : [id]) ask(one, true);
        return listFor(null);
      },
    },
    // Who hears that something has changed asks for the list again.
    { method: 'POST', path: '/api/agents/glance', for: 'device', run: () => (glance(), {}) },
    {
      method: 'POST',
      path: '/api/agents/own',
      for: 'device',
      async run({ body }) {
        const id = await addOwn(check(OwnAgentWishSchema, body));
        return { body: { agent: (await list(null)).agents.find((agent) => agent.id === id) } };
      },
    },
    {
      method: 'POST',
      path: '/api/agents',
      for: 'device',
      async run({ body }) {
        const { card, try: isMeant } = check(CardWishSchema, body);
        return { body: await addCard(card, isMeant) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/agents/cards/:name',
      for: 'device',
      run({ params }) {
        removeCard(params.name!);
        return {};
      },
    },
    {
      method: 'DELETE',
      path: '/api/agents/own/:name',
      for: 'device',
      run({ params }) {
        removeOwn(params.name!);
        return {};
      },
    },
    { method: 'GET', path: '/api/agents/:id/commands', for: 'device', run: async ({ params, query }) => ({ body: { commands: await commandsOf(params.id!, query.get('project')) } }) },
    {
      method: 'POST',
      path: '/api/agents/:id/start',
      for: 'device',
      async run({ params, body }) {
        const wish = check(AgentStartWishSchema, body);
        await setStart(params.id!, wish);
        return listFor(wish.project);
      },
    },
    ownModels.route(() => list(null), checkAgent),
    ...presets.routes(() => list(null)),
  ];

  return {
    routes,
    agentsOf,
    bringsOf,
    adapterFor,
    /** What a new chat with this agent begins with now, and in which modes it can work. */
    async startFor(id: string, projectId: string): Promise<{ options: AgentOptions; permissions: readonly Permission[] }> {
      checkAgent(id);
      const adapter = await adapterIn(id, projectId);
      return { options: startOf(adapter, ownModels.withOwn(id, (facts.get(id) ?? unknown).models), projectId), permissions: adapter.abilities.permissions };
    },
    list,
    presets: presets.all,
    noteBegun,
    /** Changed on the way, it holds for the next chat only if this is still the last one that was begun. */
    noteChanged(projectId: string, chatId: string, chat: Pick<Chat, 'adapter' | 'options'>): void {
      if (lastIn(projectId)?.chatId === chatId) noteBegun(projectId, chatId, chat);
    },
    /** The models an agent last told of; asked for now when nobody has yet. */
    async modelsOf(id: string): Promise<AgentModel[]> {
      const known = facts.get(id)?.models ?? [];
      return known.length > 0 ? ownModels.withOwn(id, known) : (await (await adapterFor(id)).models(environment({ agent: id }))).map((model) => ({ ...model, efforts: [...model.efforts] }));
    },
    /** All, installed or not. */
    async named(): Promise<Pick<Adapter, 'id' | 'label' | 'meters'>[]> {
      const all = await Promise.allSettled(ids().map(adapterFor));
      return all.flatMap((one) => (one.status === 'fulfilled' ? [{ id: one.value.id, label: one.value.label, meters: one.value.meters }] : []));
    },
    /** The line that opens a copy of a chat in a terminal (`Abilities.copyInTerminal`), where it has another account than the person's own; null: as the agent says it. */
    async copyOf({ adapter: id, projectId, options: { account } }: { adapter: string; projectId: string; options: { account?: string | undefined } }): Promise<string | null> {
      if (account === undefined || account === ownAccount) return null;
      const { abilities, accountWords } = await adapterFor(id);
      const [program, ...rest] = abilities.copyInTerminal?.split(' ') ?? [];
      const its = { agent: id, project: projectId, account };
      return program ? [...setFor(its), program, ...(accountWords?.(environment(its)) ?? []).map(quoted), ...rest].join(' ') : null;
    },
    /** The command that signs it in, as its adapter says it; none where something else is missing, or a part is left to the person. `isAway`: whoever asks sits at another computer. */
    async signInOf(id: string, isAway = false, account?: string): Promise<{ label: string; command: string }> {
      checkAgent(id);
      const { label, signIn, signInAway, signInFor } = await adapterFor(id);
      if (account !== undefined) {
        const its = signIn && accounts?.told(id, unknown)?.find((one) => one.id === account);
        if (!its) throw new Refusal(404, 'not-found', 'There is no such account.');
        const own = { agent: id, account };
        return { label: its.name ?? label, command: [...setFor(own), (isAway && signInAway) || signInFor?.(environment(own)) || signIn].join(' ') };
      }
      const command = signInCommand({ ...(facts.get(id) ?? unknown), signIn });
      if (command === null) throw new Refusal(409, 'cannot', 'There is no command that signs this agent in.');
      return { label, command: (isAway && signInAway) || command };
    },
    /** The command of its own that signs it out; none where nobody is signed in, or a part is left to the person. */
    async signOutOf(id: string): Promise<{ label: string; command: string }> {
      checkAgent(id);
      const { label, abilities } = await adapterFor(id);
      if (!signsOutHere({ ...(facts.get(id) ?? unknown), abilities })) throw new Refusal(409, 'cannot', 'There is no command that signs this agent out.');
      return { label, command: String(abilities.signOut) };
    },
    /** The command that puts it on this computer, as its maker gives it. */
    async installOf(id: string): Promise<{ label: string; command: string }> {
      checkAgent(id);
      const known = facts.get(id) ?? unknown;
      if (!installsHere(known)) throw new Refusal(409, 'cannot', 'There is no command that installs this agent, or it is here already.');
      return { label: (await adapterFor(id)).label, command: known.toDo!.command! };
    },
    /** The one a new chat of this project begins with. Waits while they are being looked for: only at the very first start is none known. */
    async readyFor(projectId: string): Promise<Agent> {
      for (;;) {
        const { agents, first } = await list(projectId);
        if (!agents.some(({ state }) => state === 'looking')) {
          return agents.find(({ id }) => id === first) ?? noAgent();
        }
        await pause(100);
      }
    },
    /** For `StartInput.ownAgent`. */
    ownOf,
    installed: () => ids().flatMap((id) => (facts.get(id)?.installed ? [{ id, version: facts.get(id)!.version, path: facts.get(id)!.path, signedIn: facts.get(id)!.signedIn }] : [])),
    /** Asks one agent now, and gives the version it says; null when it does not answer. */
    async lookAgain(id: string): Promise<string | null> {
      const adapter = await adapterFor(id).catch(() => null);
      const found = await adapter?.find(environment({ agent: id })).catch(() => null);
      ask(id, true);
      return found?.version ?? null;
    },
    /** An account is being removed: what its agent keeps of the sign-in outside of its folder goes too. */
    leaveAccount(id: string, account: string): () => Promise<void> {
      const given = environment({ agent: id, account });
      return async () => (await adapterFor(id)).leaveAccount?.(given);
    },
    /** It was looked for and is not on this computer. */
    isMissing: (id: string): boolean => facts.get(id)?.state === 'known' && !facts.get(id)!.installed,
    addCard,
    removeCard,
    /** For `StartInput.ownCard`. */
    cardOf: (id: string): StartInput['ownCard'] => cards.of(id),
    /** For the agents' own files. */
    ownPlaces: (): Places[] => cards.list().flatMap((card) => byCard(card, idOfOwnCard(card.name)).about.places ?? []),
    /** Those that are installed. */
    async there(): Promise<Adapter[]> {
      return Promise.all(ids().filter((id) => facts.get(id)?.installed).map(adapterFor));
    },
    close(): void {
      isClosed = true;
      for (const timer of timers) clearTimeout(timer);
    },
  };
}
