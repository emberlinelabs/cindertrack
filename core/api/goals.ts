import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { AgentOptions } from '../../protocol/commands.ts';
import { LandingSchema, LevelSchema, type Landing } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import type { Clock } from '../chats/clock.ts';
import { listBranches } from '../git/branches.ts';
import { plans } from '../goals/budget.ts';
import type { Opening } from '../goals/goals.ts';
import { Refused } from '../goals/states.ts';
import { check } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Services } from '../services.ts';
import type { Settings } from '../settings.ts';
import type { ApiEvent, ApiGoal, ApiKey, ApiOrder } from '../store/api.ts';
import type { Store } from '../store/open.ts';
import type { Keys } from './keys.ts';
import { insistLand, mayLand } from './may-land.ts';
import { repositoryOf, type createRepositories } from './repositories.ts';
import { asWords, isOver, openOf, titleOf, untilOf, viewOf, type View } from './view.ts';
import { wordsIn, type Say } from '../words/words.ts';

const week = 7 * 24 * 60 * 60_000;
/** So many goals of one key are worked on at once: each is a process and a folder of its own. */
const mostAtOnce = 5;

const short = z.string().trim().min(1).max(200);
/** What a call may choose of who works and from where. Not among it is what a key and a project decide: permission, sign-ins, other repositories. */
export const agentWish = {
  provider: short.optional(),
  model: short.optional(),
  effort: short.optional(),
  /** The one the work begins from and goes back to; left out: the one the project is at. */
  branch: short.optional(),
};
export const WishSchema = z.strictObject({
  /** Its name, or its id. */
  project: short.optional(),
  repository: z.string().max(300).optional(),
  wish: z.string().trim().min(1).max(20_000),
  ...agentWish,
  level: LevelSchema.exclude(['plain', 'own']).optional(),
  land: LandingSchema.shape.how.optional(),
}).refine(({ project, repository }) => (project === undefined) !== (repository === undefined), 'Name either a project or a repository.');
type Wish = z.infer<typeof WishSchema>;

/** A chat with a goal, in a folder of its own. */
export interface Beginning extends Pick<Opening, 'chatId' | 'title' | 'wish' | 'byKey' | 'cap' | 'how'> {
  id: string;
  projectId: string;
  adapter: string;
  options: AgentOptions;
  /** What the agent is told of the wish. */
  text: string;
  level: ApiOrder['level'];
  /** The full name of the branch it is cut from. */
  from?: string | undefined;
}

export interface GoalPorts {
  store: Store;
  settings: Settings;
  clock: Clock;
  keys: Pick<Keys, 'get' | 'life'>;
  agents: Pick<Services['agents'], 'list'>;
  repositories: ReturnType<typeof createRepositories>;
  language(): string;
  /** Twice with the same ids it is one goal. */
  begin(beginning: Beginning): Promise<void>;
  /** The chats that a key began without a goal: they count into the same bounds. */
  chats?: { atWork(key: ApiKey): number; share(key: ApiKey): number };
  /** What a goal that is ready would land now. A key says yes to that alone: never to files or commits that may be others'. */
  seenOf(goalId: string): Promise<string>;
  /** Its key of this name is gone: it does not land any more, if that is in time. */
  callOff(goalId: string, key: string): void;
  /** What the app does when a person presses. */
  act(action: Action, by: string): Promise<void>;
  say(chatId: string, level: 'info' | 'warning', text: string): void;
}

export type ApiGoals = ReturnType<typeof createApiGoals>;

/** The goals that keys began. Everything is done by the functions of the app; here stands only what a key may, and until when. */
export function createApiGoals({ store, settings, clock, keys, agents, repositories, language, begin: beginGoal, chats: beside, act, seenOf, callOff, say }: GoalPorts) {
  const { goals: rows, events } = store.api;
  const { now } = clock;
  /** Those that something can still happen to, by their chat. */
  const byChat = new Map<string, string>();
  const beginning = new Map<string, Promise<void>>();
  /** Calls off the end of the time for a question. */
  const late = new Map<string, () => void>();
  const listeners = new Map<string, Set<() => void>>();
  const due = new Set<string>();
  let isClosed = false;

  // ---- What happens to them

  /** Once for all that happens in one go. */
  function soon(goalId: string): void {
    if (due.size === 0) setImmediate(tendAll);
    due.add(goalId);
  }

  function tendAll(): void {
    const those = [...due];
    due.clear();
    for (const id of isClosed ? [] : those) {
      try {
        tend(id);
      } catch (error) {
        console.error(`What happened to goal ${id} could not be told to who began it:`, error);
      }
    }
  }

  function tend(goalId: string): void {
    const row = rows.get(goalId);
    if (!row) return;
    const key = keys.get(row.keyId);
    const view = viewOf(store, row, key, false);
    const last = events.last(goalId);
    const before = last && (JSON.parse(last.body) as View).state;
    // Done is done for a program: what the person does with the code later is not its question, and no time runs out for it.
    if (before && isOver(before)) return;
    // Only out of work: one that went back by "later" waits. It is not told that it was ready, so that a core that ends just here lands it at its next start.
    // One that may not land so any more is told as ready, and waits for the person.
    if (key && view.state === 'ready' && before === 'working' && row.wanted.land && mayLand(...landingOf(row)) && !barToGoal(key, row)) {
      return void land(goalId, key.name).catch((error) => console.error(`Goal ${goalId} could not be landed:`, error));
    }
    watchTime(row, key);
    if (key) shareOut(key);
    if (isOver(view.state)) byChat.delete(row.chatId);
    const body = JSON.stringify(view);
    if (body === last?.body) return;
    events.add(goalId, body, now());
    for (const listener of listeners.get(goalId) ?? []) listener();
  }

  function watchTime(row: ApiGoal, key: ApiKey | null): void {
    late.get(row.id)?.();
    late.delete(row.id);
    const open = openOf(store, row);
    if (!open || !key) return;
    const end = () => {
      if (isClosed || openOf(store, rows.get(row.id)!)?.id !== open.id) return;
      stop(row.id, key.name, (say) => say('key.late', { count: key.waitMinutes })).catch((error) => console.error(`Goal ${row.id} could not be stopped:`, error));
    };
    late.set(row.id, clock.at(untilOf(open, key)!, end));
  }

  // ---- What a key may use

  /** How this goal would land, how its project lands now, and whether its key may push. */
  function landingOf({ id, keyId }: ApiGoal): Parameters<typeof mayLand> {
    const { land, projectId } = store.goals.get(id)!;
    return [land.how, settings.of(projectId).landing.how, keys.get(keyId)?.push ?? false];
  }

  const spent = (key: ApiKey) => rows.ofKey(key.id).flatMap((row) => {
    const goal = store.goals.get(row.id);
    return goal && goal.createdAt > now() - week ? [{ row, goal }] : [];
  });

  /** What the others of this key have left for one, or less where its project says so. */
  function capFor(key: ApiKey, projectId: string, goalId: string | null, all = spent(key)): number | null {
    const own = settings.of(projectId).caps.goal;
    if (key.budget === null) return own;
    const others = all.reduce((sum, { goal }) => sum + (goal.id === goalId ? 0 : (goal.usedShare ?? 0)), beside?.share(key) ?? 0);
    return Math.min(Math.max(0, key.budget - others), own ?? 1);
  }

  /** The more one of them uses, the less the others may. `isNew`: the key had another budget until now, so also none has to be told. */
  function shareOut(key: ApiKey, isNew = false): void {
    if (key.budget === null && !isNew) return;
    const all = spent(key);
    for (const { row, goal } of all) {
      // With another cap than ours, the person has agreed to more.
      if (goal.endedAt !== null || goal.capShare !== row.cap) continue;
      const cap = capFor(key, goal.projectId, goal.id, all);
      if (cap === row.cap) continue;
      store.inOne(() => {
        store.goals.change(goal.id, { capShare: cap });
        rows.change(row.id, { cap });
      });
    }
  }

  /** What all of this key used in seven days. */
  const used = (key: ApiKey) => spent(key).reduce((sum, { goal }) => sum + (goal.usedShare ?? 0), beside?.share(key) ?? 0);

  /** `isAtWork`: for something that has its room already. */
  function checkRoom(key: ApiKey, isAtWork = false): void {
    const atWork = rows.open().filter(({ id, keyId, state }) => keyId === key.id && (state === 'coming' || ['working', 'needs-you'].includes(store.goals.get(id)!.state)));
    if (!isAtWork && atWork.length + (beside?.atWork(key) ?? 0) >= mostAtOnce) throw new Refusal(429, 'too-many-goals', `This key has ${mostAtOnce} goals and chats at work. Wait for one to end, or stop one.`);
    if (key.budget !== null && used(key) >= key.budget) throw new Refusal(429, 'budget-used', 'This key has used its budget of seven days.');
  }

  function placeFor(key: ApiKey, { project, repository }: Pick<Wish, 'project' | 'repository'>): ApiOrder['place'] {
    // One answer for a place that is not there and one the key does not open.
    const notOpen = () => new Refusal(404, 'not-found', `This key opens no such ${project === undefined ? 'repository' : 'project'}.`);
    if (project === undefined) {
      const its = repositoryOf(repository!);
      if (!its) throw new Refusal(400, 'bad-address', 'Only a repository on GitHub can be named: https://github.com/<owner>/<name>.');
      if (!key.repositories.includes(its.id)) throw notOpen();
      return { repository: its.address };
    }
    const own = store.shown.projects(store.projects.list()).filter(({ id }) => key.projects.includes(id));
    const byId = own.find(({ id }) => id === project);
    const [named, ...others] = byId ? [byId] : own.filter(({ name }) => name === project);
    if (!named) throw notOpen();
    if (others.length > 0) throw new Refusal(409, 'two-of-them', `This key opens ${others.length + 1} projects of this name. Use the id of one: ${[named, ...others].map(({ id }) => id).join(', ')}.`);
    return { projectId: named.id };
  }

  /** The branch of this name, here or on the server it was fetched from. */
  async function refOf(projectId: string, branch: string | undefined): Promise<string | undefined> {
    if (branch === undefined) return undefined;
    const all = await listBranches(store.projects.list().find(({ id }) => id === projectId)!.path);
    const its = all.find(({ name }) => name === branch) ?? all.find(({ name }) => name === `origin/${branch}`);
    if (!its) throw new Refusal(400, 'no-branch', `There is no branch "${branch}".`);
    return its.ref;
  }

  type Listed = Awaited<ReturnType<typeof agents.list>>['agents'][number];
  /** Null: this agent cannot work for this key. */
  function permissionFor(key: ApiKey, { start, abilities }: Listed): AgentOptions['permission'] | null {
    if (key.free && abilities.permissions.includes('free')) return 'free';
    return [start.permission, 'ask' as const, 'edits' as const].find((one) => (one === 'ask' || one === 'edits') && abilities.permissions.includes(one)) ?? null;
  }
  const isMetered = (key: ApiKey, { id }: Pick<Listed, 'id'>) => key.budget === null || id in plans;

  /** What a key could not begin now it does not carry on either, be it a goal or a chat: why not, or null. */
  function barTo(key: ApiKey, place: ApiOrder['place'], chatId: string): Refusal | null {
    const isOpen = 'projectId' in place
      ? key.projects.includes(place.projectId) && store.shown.projects(store.projects.list()).some(({ id }) => id === place.projectId)
      : key.repositories.includes(repositoryOf(place.repository)!.id);
    if (!isOpen) return new Refusal(409, 'place-closed', 'This key does not open the place of this any more.');
    const { adapter, options } = store.chats.get(chatId)!;
    if (options.permission === 'free' && !key.free) return new Refusal(409, 'not-free', 'This works without asking for permission, and this key may not go without any more.');
    return isMetered(key, { id: adapter }) ? null : new Refusal(409, 'no-meter', 'This key has a budget, and what the agent of this uses cannot be reckoned as a share of a plan.');
  }
  const barToGoal = (key: ApiKey, { id, wanted }: ApiGoal) => barTo(key, wanted.place, store.goals.get(id)!.leadChatId);

  /** What this key could name in a call: nothing of what it opens is news to it. */
  async function offers(key: ApiKey) {
    const known = await agents.list(null);
    const land = (own: Landing['how']) => LandingSchema.shape.how.options.filter((how) => mayLand(how, own, key.push));
    return {
      projects: store.shown.projects(store.projects.list()).filter(({ id }) => key.projects.includes(id)).map(({ id, name }) => ({ id, name, land: land(settings.of(id).landing.how) })),
      repositories: key.repositories,
      agents: known.agents.filter((agent) => agent.installed && isMetered(key, agent) && permissionFor(key, agent) !== null)
        .map(({ id, label, models }) => ({ provider: id, name: label, models: models.map((one) => ({ model: one.id, name: one.label, efforts: one.efforts })) })),
      levels: LevelSchema.exclude(['plain', 'own']).options,
    };
  }

  async function agentFor(key: ApiKey, { provider, model, effort }: Pick<Wish, 'provider' | 'model' | 'effort'>, projectId: string | null): Promise<Pick<ApiOrder, 'adapter' | 'options'>> {
    // One that is named is asked alone.
    const known = await agents.list(projectId, provider === undefined ? undefined : [provider]);
    const agent = known.agents.find(({ id }) => id === (provider ?? known.first));
    if (!agent) throw new Refusal(400, 'no-agent', provider ? `There is no agent "${provider}".` : 'No agent is known here yet. Name one with "provider".');
    const { label, state, installed, models, start } = agent;
    if (state !== 'looking' && !installed) throw new Refusal(409, 'no-agent', `${label} is not installed on this computer.`);
    if (model && models.length > 0 && !models.some((one) => one.id === model)) throw new Refusal(400, 'no-model', `${label} has no model "${model}". It has: ${models.map((one) => one.id).join(', ')}.`);
    // A leaked key would have no end to what it uses.
    if (!isMetered(key, agent)) throw new Refusal(409, 'no-meter', `This key has a budget, and what ${label} uses cannot be reckoned as a share of a plan.`);
    const permission = permissionFor(key, agent);
    if (!permission) throw new Refusal(409, 'never-asks', `${label} cannot ask for permission, and this key may not go without.`);
    const isOther = model !== undefined && model !== start.model;
    const efforts = models.find((one) => one.id === (model ?? start.model))?.efforts;
    if (effort !== undefined && efforts && !efforts.includes(effort)) throw new Refusal(400, 'no-effort', `This model has no effort "${effort}". It has: ${efforts.join(', ') || 'none'}.`);
    return { adapter: agent.id, options: { ...start, permission, ...(isOther && { model, effort: null, fast: false }), ...(effort !== undefined && { effort }) } };
  }

  // ---- Beginning

  async function begin(key: ApiKey, sent: unknown, repeatKey: string | null): Promise<string> {
    const wish = check(WishSchema, sent);
    const known = await repeated(key, wish, repeatKey);
    if (known) return known;
    const place = placeFor(key, wish);
    if (wish.land && 'projectId' in place) insistLand(wish.land, settings.of(place.projectId).landing.how, key.push);
    checkRoom(key);
    // Of a repository that is not here yet it is known only then.
    if ('projectId' in place) await refOf(place.projectId, wish.branch);
    const agent = await agentFor(key, wish, 'projectId' in place ? place.projectId : null);
    // Time has passed: from here to the row nothing waits.
    if (keys.life(key.id).aborted) throw new Refusal(401, 'key-over', 'This key was taken back.');
    checkRoom(key);
    const wanted: ApiOrder = { sent: wish, wish: wish.wish, place, ...agent, level: wish.level ?? null, land: wish.land ?? null, ...(wish.branch !== undefined && { branch: wish.branch }) };
    const row: ApiGoal = { id: newId(), keyId: key.id, chatId: newId(), repeatKey, wanted, state: 'coming', why: null, cap: null, said: null, at: now() };
    if (!rows.add(row)) return (await repeated(key, wish, repeatKey))!;
    const work = carryOut(row);
    // A repository takes its time, and what becomes of it is told by the goal.
    if ('projectId' in place) await work.catch((error) => {
      if (!isClosed) rows.remove(row.id);
      throw error;
    });
    return row.id;
  }

  /** The goal of the same call before. */
  async function repeated(key: ApiKey, wish: Wish, repeatKey: string | null): Promise<string | null> {
    const row = repeatKey === null ? null : rows.ofRepeat(key.id, repeatKey);
    if (!row) return null;
    if (!isDeepStrictEqual(row.wanted.sent, wish)) throw new Refusal(422, 'other-wish', 'This Idempotency-Key was sent before with another wish.');
    if ('projectId' in row.wanted.place) await beginning.get(row.id);
    return row.id;
  }

  /** Rejects when it cannot be begun, and has written down why. */
  function carryOut(row: ApiGoal): Promise<void> {
    byChat.set(row.chatId, row.id);
    soon(row.id);
    const work = bring(row).catch((error) => {
      // Of a core that ends: the next one goes on with it.
      if (isClosed) throw error;
      const isSaid = error instanceof Refusal || error instanceof Refused;
      if (!isSaid) console.error(`Goal ${row.id} of a key could not be begun:`, error);
      const why = isSaid ? error.text : 'It could not be begun. CinderTrack\'s own window says why.';
      rows.change(row.id, { state: 'failed', why });
      // Its agent may be at work already, without a goal.
      if (store.chats.get(row.chatId)) act({ type: 'stop', chatId: row.chatId }, '').catch((failed) => console.error(`The agent of goal ${row.id} could not be stopped:`, failed));
      byChat.delete(row.chatId);
      soon(row.id);
      throw isSaid ? error : new Refusal(500, 'failed', why);
    }).finally(() => beginning.delete(row.id));
    beginning.set(row.id, work);
    // Whoever waits for it hears it as well.
    work.catch(() => {});
    return work;
  }

  async function bring({ id, keyId, chatId, wanted }: ApiGoal): Promise<void> {
    const { place, wish, adapter, options, level, land, branch } = wanted;
    // Else the last core ended just after it had begun.
    if (!store.goals.get(id)) {
      const projectId = 'projectId' in place ? place.projectId : await fetched(place.repository);
      if (rows.get(id)!.state !== 'coming') return;
      const from = await refOf(projectId, branch);
      const key = keys.get(keyId);
      if (!key) throw new Refusal(409, 'key-over', 'The key was taken back before the goal could begin.');
      // How a repository lands is known only now.
      if (land) insistLand(land, settings.of(projectId).landing.how, key.push);
      const cap = capFor(key, projectId, id);
      rows.change(id, { cap });
      await beginGoal({ id, chatId, projectId, adapter, options, level, title: titleOf(wish), wish, text: asWords(wish), byKey: key.name, cap, how: land ?? undefined, from });
    }
    // It may have been dropped, or its key taken back, while it began.
    const { state } = rows.get(id)!;
    rows.change(id, { state: 'begun' });
    soon(id);
    if (state !== 'coming') await end(id, keys.get(keyId)?.name ?? '');
  }

  async function fetched(address: string): Promise<string> {
    const repository = repositoryOf(address)!;
    return repositories.project(repository).catch((error) => {
      console.error(`${repository.address} could not be fetched:`, error);
      throw new Refusal(502, 'not-fetched', `github.com/${repository.id} could not be fetched with the sign-in of this computer.`);
    });
  }

  // ---- Ending

  /** The goal is dropped and its agent stops; its branch and its chat stay. */
  async function end(goalId: string, by: string): Promise<void> {
    await act({ type: 'goal-drop', goalId }, by);
    await act({ type: 'stop', chatId: rows.get(goalId)!.chatId }, by);
  }

  async function stop(goalId: string, by: string, why: ((say: Say) => string) | null): Promise<void> {
    const { state, chatId } = rows.get(goalId)!;
    // First: the goal that is over is told with it.
    rows.change(goalId, { ...(why && { why: why(wordsIn('en')) }), ...(state === 'coming' && { state: 'failed' }) });
    soon(goalId);
    if (state !== 'begun') return;
    try {
      await end(goalId, by);
    } catch (error) {
      if (why) rows.change(goalId, { why: null });
      throw error;
    }
    if (why) say(chatId, 'warning', why(wordsIn(language())));
  }

  // ---- What a key does with one

  /** Presses of keys that are not in the line yet. */
  const pressing = new Map<string, Promise<void>>();

  async function land(goalId: string, by: string): Promise<void> {
    const row = rows.get(goalId)!;
    // Let in a moment before.
    const key = keys.get(row.keyId);
    if (!key) throw new Refusal(401, 'key-over', 'This key was taken back.');
    const bar = barToGoal(key, row);
    if (bar) throw bar;
    insistLand(...landingOf(row));
    const work = seenOf(goalId).then((seen) => act({ type: 'goal-land', goalId, seen, commits: 'app' }, by));
    pressing.set(goalId, work);
    await work.finally(() => { if (pressing.get(goalId) === work) pressing.delete(goalId); });
  }

  /** One that this key began; any other is not there. */
  function own(key: ApiKey, goalId: string): ApiGoal {
    const row = rows.get(goalId);
    if (row?.keyId !== key.id) throw new Refusal(404, 'not-found', 'This key has begun no such goal.');
    return row;
  }
  function begun(key: ApiKey, goalId: string): ApiGoal {
    const row = own(key, goalId);
    if (store.goals.get(goalId)) return row;
    throw new Refusal(409, 'goal-state', row.state === 'coming' ? 'This goal has not begun yet.' : 'This goal never began.');
  }

  const off = store.onChange(({ goals, chats }) => {
    for (const goalId of goals) if (rows.get(goalId)) soon(goalId);
    if (byChat.size === 0) return;
    for (const chatId of chats) {
      // While a helper works, who waits for it does not rest.
      const goalId = byChat.get(chatId) ?? byChat.get(store.helpers.get(chatId)?.parentChatId ?? '');
      if (goalId) soon(goalId);
    }
  });

  /** Resolves when there is something new, when `gone` ends, or after a while in which nothing was. */
  function news(goalId: string, gone: AbortSignal, more?: (tell: () => void) => () => void): { heard: Promise<void>; done(): void } {
    const { promise: heard, resolve } = Promise.withResolvers<void>();
    const mine = listeners.get(goalId) ?? new Set();
    listeners.set(goalId, mine.add(resolve));
    const timer = setTimeout(resolve, 15_000);
    timer.unref();
    gone.addEventListener('abort', () => resolve(), { once: true });
    const offMore = more?.(resolve);
    const done = () => {
      clearTimeout(timer);
      offMore?.();
      mine.delete(resolve);
      if (mine.size === 0 && listeners.get(goalId) === mine) listeners.delete(goalId);
    };
    return { heard, done };
  }

  return {
    begin,
    own,
    stop,
    news,
    used,
    shareOut,
    checkRoom,
    barTo,
    isMetered,
    placeFor,
    refOf,
    offers,
    agentFor,
    fetched,
    /** `whole`: with what the proofs printed. */
    view: (key: ApiKey, goalId: string, whole: boolean): View => viewOf(store, own(key, goalId), key, whole),
    /** As it was last told, which is not `ready` for one that lands by itself. */
    stateTold(goalId: string): View['state'] | null {
      const last = events.last(goalId);
      return last && (JSON.parse(last.body) as View).state;
    },
    /** `questionId`: only if it is still this one that waits. */
    async answer(key: ApiKey, goalId: string, text: string, questionId?: string): Promise<void> {
      const open = openOf(store, begun(key, goalId));
      if (!open) throw new Refusal(409, 'asks-nothing', 'This goal asks nothing.');
      if (questionId !== undefined && questionId !== open.id) throw new Refusal(409, 'other-question', 'This question is over. The goal asks another one now.');
      if (open.isForPerson) throw new Refusal(409, 'not-yours', 'Only the person can answer this, in CinderTrack itself.');
      await act(open.act(text), key.name);
    },
    async sendBack(key: ApiKey, goalId: string, text: string): Promise<void> {
      // Only the person takes a landing back, and works on it again.
      const row = begun(key, goalId);
      if (store.goals.get(goalId)!.state === 'done') throw new Refusal(409, 'goal-state', 'This goal has landed, so it cannot be sent back.');
      const bar = barToGoal(key, row);
      if (bar) throw bar;
      await act({ type: 'goal-send-back', goalId, round: store.goals.get(goalId)!.round, text: asWords(text) }, key.name);
    },
    async land(key: ApiKey, goalId: string): Promise<void> {
      await land(begun(key, goalId).id, key.name);
    },
    async drop(key: ApiKey, goalId: string): Promise<void> {
      if (own(key, goalId).state === 'failed') begun(key, goalId);
      await stop(goalId, key.name, null);
    },
    /** What became of it since the event `after`, and then what becomes of it, until it is over. Null: nothing for a while. */
    async *follow(goalId: string, after: number, gone: AbortSignal): AsyncGenerator<ApiEvent | null> {
      // One that is not known here was told by another store: all of it again.
      let at = after > (events.last(goalId)?.id ?? 0) ? 0 : after;
      while (!gone.aborted) {
        const { heard, done } = news(goalId, gone);
        try {
          const fresh = events.after(goalId, at);
          for (const event of fresh) {
            yield event;
            at = event.id;
            if (isOver((JSON.parse(event.body) as View).state) && at === events.last(goalId)?.id) return;
          }
          if (fresh.length > 0) continue;
          await heard;
        } finally {
          done();
        }
        if (!gone.aborted && events.after(goalId, at).length === 0) yield null;
      }
    },
    isToldAll(goalId: string, after: number): boolean {
      const last = events.last(goalId);
      return last !== null && last.id === after && isOver((JSON.parse(last.body) as View).state);
    },
    /** Its goals at work go by its new budget and time. */
    keyChanged(key: ApiKey): void {
      shareOut(key, true);
      for (const { id, keyId, state } of rows.open()) if (keyId === key.id && state === 'begun') soon(id);
    },
    /** After a key was taken back. What is ready stays for the person, and does not land by what the key has pressed. */
    async stopThoseOf(key: ApiKey): Promise<void> {
      const all = rows.open().filter(({ keyId }) => keyId === key.id);
      const those = all.filter(({ id, state }) => state === 'coming' || ['working', 'needs-you'].includes(store.goals.get(id)!.state));
      const others = all.filter((row) => !those.includes(row));
      // At once, and again for what was being pressed in this moment.
      for (const { id } of others) callOff(id, key.name);
      await Promise.all([
        ...those.map(({ id }) => stop(id, key.name, (say) => say('key.taken', { key: key.name }))),
        ...others.map(({ id }) => pressing.get(id)?.catch(() => {}).then(() => callOff(id, key.name))),
      ]);
    },
    /** Goes on with what the last core has left. */
    start(): void {
      if (isClosed) return;
      for (const row of rows.open()) {
        if (row.state === 'coming') void carryOut(row).catch(() => {});
        else byChat.set(row.chatId, row.id), soon(row.id);
      }
    },
    close(): void {
      isClosed = true;
      off();
      for (const callOff of late.values()) callOff();
    },
  };
}
