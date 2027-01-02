import type { Abilities } from '../../adapters/contract.ts';
import type { AgentOptions, Permission } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { agentsIn, type Agent, type Preset, type PresetAgent } from '../../protocol/services.ts';
import type { Action } from '../../protocol/wire.ts';
import { workedIn } from '../../protocol/worked.ts';
import { order } from '../../protocol/orders.ts';
import { goalOf, listOfPresets, type Answer, type Helpers, type NamedPreset } from '../agent-tools/tools.ts';
import type { Chats } from '../chats/chats.ts';
import { folderIsNew } from '../chats/new-folder.ts';
import type { Clock } from '../chats/clock.ts';
import { takeCall } from '../chats/named-presets.ts';
import type { Files } from '../chats/files.ts';
import { refuse } from '../chats/refuse.ts';
import { commitOf, spotOf } from '../git/look.ts';
import { between } from '../git/states.ts';
import { goalName, removeWorktree, type Removed } from '../git/worktree.ts';
import type { Question } from '../goals/book.ts';
import type { Goals } from '../goals/goals.ts';
import { agentsCalled } from '../goals/on-way.ts';
import { lookedAt } from '../goals/proofs.ts';
import { Refused } from '../goals/states.ts';
import { look } from '../goals/tree.ts';
import type { Judge } from '../permissions/judge.ts';
import { slugOf } from '../presets.ts';
import type { Settings } from '../settings.ts';
import type { Chat } from '../store/chats.ts';
import type { End, HelperRow } from '../store/helpers.ts';
import type { Change, Store } from '../store/open.ts';
import { askingOn, widened } from './asking.ts';
import { asksNot, canBegin, choose, hasPlace, insistOn, isNamed, modeFor, namesOf, narrower, orderOf } from './choose.ts';
import { leftIn, makeCopy, makeOwn, throwAway, type NewFolder } from './folders.ts';
import { checkText, endOf, hasOnlyLeft, type Seen } from './report.ts';
import { tellsOf } from './tells.ts';

export interface CrewPorts {
  store: Store;
  settings: Settings;
  goals: Pick<Goals, 'get' | 'join' | 'left' | 'usedBy' | 'mend' | 'ownFiles' | 'wantsPictures' | 'worked'>;
  chats: Pick<Chats, 'queue' | 'questions' | 'alone' | 'isBusy'>;
  files: Pick<Files, 'keep'>;
  /** Our own data folder. */
  home: string;
  clock: Clock;
  language(): string;
  abilitiesOf(adapter: string): Promise<Abilities>;
  /** The options of a chat that begins, with the account it takes where there are several (`accounts.ts`). */
  settled?(adapter: string, projectId: string, options: AgentOptions): AgentOptions;
  /** What is known of these agents for a new chat in this project. */
  agents(projectId: string, only?: string[]): Promise<Agent[]>;
  /** Those of the person: a helper of the same name begins as it says. */
  presets?(): Preset[];
  /** Whether this agent may help in this chat at all, whatever the person allows there. Not there: each may. */
  mayHelp?(chatId: string, adapter: string): boolean;
  /** Whether only the person may allow this act in this chat, whoever else may answer there. */
  isForPerson: Judge['isForPerson'];
  /** Tells that an answer about agents or settings is another one now. */
  onNews(listener: () => void): () => void;
  /** Resolves when the chats an earlier core left are taken up. */
  recovered: Promise<unknown>;
}

/** The setting for all: what Stop in a chat does with its helpers. */
export const helpersOnStop = 'helpers-on-stop';

const minute = 60_000;
/** Background work that has just ended may wake its agent. */
const mayWake = 2000;
const patience = 10 * minute;
/** For one of which only the background is left (`hasOnlyLeft`). */
const leftPatience = 2 * minute;
/** So long a start waits for an agent that was never asked for its models. */
const forModels = 8000;

export type Crew = ReturnType<typeof createCrew>;
type Role = NonNullable<HelperRow['role']>;
type Input = Parameters<Helpers['start']>[1];

const yes = (text: string): Answer => ({ ok: true, text });
const no = (text: string): Answer => ({ ok: false, text });
const notReckoned = (who: string) => `This chat was begun with a key that has a budget, and what ${who} uses cannot be reckoned as a share of a plan. Nothing was begun.`;
/** As agents are told of it. */
export const namedOf = (preset: Preset): NamedPreset => ({ name: slugOf(preset), note: preset.note, count: agentsIn(preset).length });
const roles: Record<'read' | 'tried', Role> = { read: 'reader', tried: 'breaker' };

/**
 * Helpers: chats that agents begin for a task of their own, and the checks a person asks for. All that has to happen follows from what is
 * written down, so that a core may end at any moment; what is only in memory here is who waits and what is being done.
 */
export function createCrew(ports: CrewPorts) {
  const { store, settings, goals, chats, files, home, clock, abilitiesOf, settled = (_, __, options) => options, mayHelp = () => true } = ports;
  const { helpers: rows, outbox } = store;
  const { now } = clock;
  const launching = new Set<string>();
  const sweeping = new Set<string>();
  /** Checks whose folder is there again because a person writes to them. */
  const visited = new Set<string>();
  /** When each last gave a sign, and those whose background was seen at work after their turn. */
  const signs = new Map<string, number>();
  const wakeable = new Set<string>();
  const working = new Set<Promise<unknown>>();
  let callOff = () => {};
  let isReady = false;
  let isClosed = false;

  /** Nobody waits for it but `close`. */
  function meanwhile(what: string, work: Promise<unknown>): void {
    const mine = work.catch((error) => { if (!isClosed) console.error(`${what} failed:`, error); });
    working.add(mine);
    void mine.then(() => working.delete(mine));
  }

  // ---- Who may, and who does

  const isAtWork = ({ id, turnId, background }: Chat) => turnId !== null || background.length > 0 || outbox.awaitsTurn(id);
  const isCapped = (goalId: string | null) => goalId !== null && (store.goals.get(goalId)?.question as Question | null)?.about.kind === 'cap';
  const lineOf = (chatId: string) => store.chats.lines([chatId])[0]!;
  const tells = tellsOf({ ...ports, isAtWork, isCapped, lineOf, meanwhile, isReady: () => isReady, isClosed: () => isClosed });

  /** The chat that calls; refused where nobody would hear the answer, or where it may not. */
  function caller(chatId: string): Chat {
    const chat = store.chats.get(chatId)!;
    if (chat.parentChatId !== null) throw new Refused('helper-depth', 'A helper gets no helpers of its own. Do the work yourself, or say in your last message what is left for others.');
    if (!isAtWork(chat)) throw new Refused('helper-late', 'Your turn is over, so nobody would hear of this. Nothing was done.');
    return chat;
  }

  function mine(parentId: string, name: string, hint = ''): HelperRow {
    const all = rows.ofParent(parentId);
    const found = all.find((one) => one.id === name) ?? all.findLast((one) => one.name === name);
    if (found) return found;
    throw new Refused('no-helper', `You have no helper "${name}".${all.length > 0 ? ` Yours: ${all.map((one) => `${one.name} (${one.id})`).join(', ')}.` : ''}${hint}`);
  }

  /** These agents, once each has been asked for its models; nobody waits for that for ever. */
  async function agentsFor(projectId: string, wanted?: string[]): Promise<Agent[]> {
    const late = Promise.withResolvers<void>();
    const timer = setTimeout(late.resolve, forModels);
    let isLate = false;
    void late.promise.then(() => (isLate = true));
    try {
      for (;;) {
        const news = Promise.withResolvers<void>();
        const deaf = ports.onNews(news.resolve);
        const agents = await ports.agents(projectId, wanted);
        if (!isLate && !isClosed && agents.some(({ state }) => state === 'looking')) await Promise.race([news.promise, late.promise]);
        else return deaf(), agents;
        deaf();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** The preset a name brings along. What the agent names itself stands before it. */
  const presetFor = ({ name, provider, model, effort }: Input) => (name === undefined || provider || model || effort ? undefined : ports.presets?.().find((one) => slugOf(one) === name));
  /** Those the person chose at a step of its workflow. What they do not say of model and effort is as for any other helper. */
  const chosenAtStep = (parent: Chat, { name, provider, model, effort }: Input) =>
    (provider || model || effort ? undefined : agentsCalled(settings.ofChat(parent.id, parent.projectId).workflow, name)?.map((one) => ({ provider: one.adapter, model: one.model ?? undefined, effort: one.effort ?? undefined })));

  /** `preset`: one agent of it, under its name. `wider`: the person has to allow this first; null: they have. */
  async function chosenFor(parent: Chat, given: Pick<Input, 'provider' | 'model' | 'effort'>, isCheck: boolean, preset?: PresetAgent & Pick<Preset, 'name'>) {
    const now = settings.helpersOf(parent.id, parent.projectId);
    const provider = preset ? preset.adapter : given.provider;
    const some = await agentsFor(parent.projectId, [...new Set([parent.adapter, ...(now.how === 'chosen' ? now.providers.map((one) => one.adapter) : []), ...(provider ? [provider.trim().toLowerCase()] : [])])]);
    // By the name a person reads it is found only among all of them.
    const all = provider === undefined || some.some((one) => isNamed(provider, one)) ? some : await agentsFor(parent.projectId);
    if (preset) insistOn(preset, all);
    const agents = all.filter(({ id }) => id === parent.adapter || mayHelp(parent.id, id));
    const wanted = provider === undefined ? undefined : all.find((one) => isNamed(provider, one));
    if (wanted && !agents.includes(wanted)) throw new Refused('helper-choice', notReckoned(wanted.label));
    const named = provider === undefined ? parent.adapter : wanted?.id;
    const wider = named !== undefined && (provider !== undefined || now.how === 'off') ? widened(now, parent.adapter, named) : null;
    const order = { delegation: wider ?? now, parent: { adapter: parent.adapter, ...parent.options }, agents, isCheck };
    const chosen = choose(preset ? orderOf(preset, order) : { ...order, wish: given });
    const its = agents.find(({ id }) => id === chosen.adapter)!;
    const { model, effort } = chosen.options;
    const who = [its.label, model && (its.models.find(({ id }) => id === model)?.label ?? model), effort].filter(Boolean).join(', ');
    return { chosen, wider, who };
  }

  /** A goal at its budget begins nothing more; neither does one of which so little is left that `count` helpers as the last ones would break it. */
  function checkBudget(goalId: string | null, count = 1): void {
    if (goalId === null) return;
    const left = goals.left(goalId);
    if (left === Infinity) return;
    const used = rows.ofParent(goals.get(goalId).leadChatId).filter((one) => one.goalId === goalId && one.state === 'ended').map((one) => goals.usedBy(one.id));
    const usual = used.length > 0 ? used.reduce((sum, one) => sum + one, 0) / used.length : 0;
    if (left > 0 && left >= usual * count) return;
    const share = (value: number) => `${Number((value * 100).toFixed(2))}%`;
    throw new Refused('helper-budget', `No helper was begun: ${left <= 0 ? 'the budget of this goal is used up' : `${share(left)} of the week is left of the budget of this goal, and its helpers used ${share(usual)} each so far`}. Do the rest yourself.`);
  }

  // ---- Beginning

  /** `also`: names given a moment ago, whose helpers are not there yet. */
  function nameFor(parentId: string, wanted: string | undefined, role: Role | null, also: string[] = []): string {
    const taken = new Set([...rows.ofParent(parentId).map((one) => one.name), ...also]);
    const first = wanted ?? role ?? 'helper';
    for (let n = 1; ; n++) {
      const name = n === 1 ? first : `${first}-${n}`;
      if (!taken.has(name)) return name;
    }
  }

  /** The chat is there at once, also while it waits. Within a transaction. */
  function add(parent: Chat, { adapter, options: wished }: { adapter: string; options: AgentOptions }, its: Pick<HelperRow, 'name' | 'role' | 'goalId' | 'ownFolder' | 'task' | 'asked' | 'askedIn'>, id = idBeside(parent.id, newId())): HelperRow {
    const { projectId, folder, branch, cutFrom } = parent;
    // No agent chooses an account: a subagent has that of the chat it works for, one of another kind that of the project.
    const { account: _, ...others } = wished;
    const { account } = parent.options;
    const options = adapter !== parent.adapter ? settled(adapter, projectId, others) : { ...others, ...(account !== undefined && { account }) };
    store.chats.add({ id, projectId, parentChatId: parent.id, title: its.name, adapter, options, folder, branch, cutFrom, createdAt: now() });
    for (const name of ['way', 'moreTools']) store.settings.set(id, name, store.settings.get(parent.id, name));
    rows.add({ id, parentChatId: parent.id, ...its, run: 1, state: 'waiting', askedAt: now() });
    if (its.goalId && its.role) goals.join(its.goalId, id, its.role);
    // What one with a folder of its own runs there says nothing about the files of the goal.
    else if (its.goalId && !its.ownFolder) store.goalChats.add({ goalId: its.goalId, chatId: id, round: goals.get(its.goalId).round, role: 'maker' });
    takePlaces();
    return rows.get(id)!;
  }

  /** Gives free places to those that wait, the oldest first; one that may not begin yet holds up nobody. */
  function takePlaces(): void {
    if (!isReady || isClosed) return;
    store.inOne(() => {
      for (const row of rows.waiting()) {
        const [chat, parent] = [store.chats.get(row.id)!, store.chats.get(row.parentChatId)!];
        if (chat.archivedAt !== null || parent.archivedAt !== null) rows.change(row.id, { state: 'ended', how: 'stopped', endedAt: now() });
        // Nobody needs a look at what has landed or was dropped.
        else if (row.role && store.goals.get(row.goalId!)!.endedAt !== null) rows.change(row.id, { state: 'ended', how: 'stopped', endedAt: now() });
        else if (!isCapped(row.goalId) && hasPlace(settings.helpersOf(parent.id, parent.projectId), chat.adapter, rows.atWork().map(({ id }) => store.chats.get(id)!.adapter))) {
          rows.change(row.id, { state: 'starting' });
          launch(row.id);
        }
      }
    });
  }

  const asking = askingOn({ store, settings, now, language: ports.language, follow: chats.queue.follow, begin: (parent, { id, chosen, name, its }) => void add(parent, chosen, { ...its, name: nameFor(parent.id, name, its.role) }, id) });

  function launch(id: string): void {
    if (launching.has(id)) return;
    launching.add(id);
    // Alone with the chat: its folder may still be taken away from the last time. This begins after the transaction it is called in.
    const { run } = rows.get(id)!;
    const work = chats.alone(id, (endRunner) => begin(id, endRunner)).catch(async (error) => {
      const row = rows.get(id)!;
      if (isClosed || row.state !== 'starting' || row.run !== run) return;
      end(row, 'failed', `it could not be begun: ${(error as Error).message}`);
      await unmake(rows.get(id)!);
    });
    meanwhile(`Beginning helper ${id}`, work.finally(() => {
      launching.delete(id);
      // Stopped and told to go on while this one was being begun: that is another run.
      if (!isClosed && rows.get(id)?.state === 'starting') launch(id);
    }));
  }

  async function begin(id: string, endRunner: () => Promise<void>): Promise<void> {
    const row = rows.get(id)!;
    if (row.state !== 'starting') return;
    const parent = store.chats.get(row.parentChatId)!;
    const from = parent.folder;
    let folder: NewFolder | null = null;
    let seen: Seen | null = null;
    if (row.role) {
      if (row.run > 1) await endRunner();
      ({ folder, seen } = await copyFor(row, from));
    // One that was stopped before it began has none yet, whichever run this is.
    } else if (row.ownFolder && !row.made?.folder) folder = await madeUnder(row, from, () => makeOwn);
    if (isClosed) return;

    const { permissions } = await abilitiesOf(store.chats.get(id)!.adapter);
    const isBegun = store.inOne(() => {
      // Stop may have come while the folder was made.
      const current = rows.get(id)!;
      if (current.state !== 'starting' || current.run !== row.run) return false;
      const chat = store.chats.get(id)!;
      // As the parent may now: that may have changed since it asked.
      const permission = modeFor(narrower(chat.options.permission, store.chats.get(parent.id)!.options.permission), permissions);
      if (!permission) throw new Error('its agent has no mode as narrow as that of its parent now');
      if (permission !== chat.options.permission) store.chats.change(id, { options: { ...chat.options, permission }, runStale: true });
      if (folder) {
        store.chats.change(id, { folder: folder.at, branch: folder.branch, cutFrom: folder.cutFrom });
        folderIsNew(store, id);
      }
      rows.change(id, { state: 'running', beganAt: now(), beganSeq: chat.seq, ...(folder && { made: madeOf(folder) }) });
      const goal = row.goalId ? store.goals.get(row.goalId) : null;
      const goesOn = isGoneOn(row);
      // Who begins it was asked after any Stop: a queue the person holds refuses everybody but their own "Go on".
      outbox.hold(id, false);
      // An earlier order may still wait there unread, and the same comes again.
      if (row.role && goesOn) for (let run = 1; run < row.run; run++) outbox.takeBack(id, `${id}-${run}`);
      const text = row.role ? checkText(row.role, goal!, row.task, { ...seen!, own: goals.ownFiles(goal!.id) }) : goesOn ? order('helperGoOn') : row.task;
      chats.queue.follow(id, { id: `${id}-${row.run}`, text, files: [], from: 'app' });
      return true;
    });
    signs.set(id, now());
    if (!isBegun) await unmake(rows.get(id)!);
  }

  /** What was made for one that did not begin after all. */
  async function unmake(row: HelperRow): Promise<void> {
    if (!row.made || row.made.folder) return;
    await throwAway({ from: store.chats.get(row.parentChatId)!.folder, home, name: row.made.name });
    if (row.beganAt === null) rows.change(row.id, { made: null });
  }

  const madeOf = ({ name, folder, base, tree }: NewFolder) => ({ name, folder, base, tree });

  /** Its name is written down first, so that nothing a killed core began to make is left behind. */
  async function madeUnder(row: HelperRow, from: string, how: () => typeof makeOwn): Promise<NewFolder> {
    const name = row.made?.name ?? goalName(row.name);
    if (row.made) await throwAway({ from, home, name });
    rows.change(row.id, { made: { base: null, tree: null, ...row.made, name, folder: null } });
    return how()({ from, home, name });
  }

  /** A fresh copy of the maker's files, in the same place as the last one: an agent takes its session up only where it began it. */
  async function copyFor(row: HelperRow, from: string): Promise<{ folder: NewFolder; seen: Seen }> {
    const goal = goals.get(row.goalId!);
    // One that was stopped has not seen all of it, or nothing: it looks as if for the first time.
    const again = row.run > 1 && !isGoneOn(row) && store.chats.get(row.id)!.seq > 0;
    const before = again ? (row.made?.tree ?? null) : null;
    // Looked at first: if the maker writes meanwhile, the proof is at worst taken for older than it is.
    const { tree } = await look(goal.folder, goal.base);
    const folder = await madeUnder(row, from, () => makeCopy);
    store.settings.set(row.id, lookedAt, tree);
    const files = before && folder.tree ? [...(await between(folder.folder, before, folder.tree)).keys()] : null;
    const pictures = row.role === 'breaker' && (await goals.wantsPictures(goal.id, row.id));
    return { folder, seen: { again, since: files && { tree: before!, files }, missing: folder.missing, pictures } };
  }

  // ---- Ending

  /** The run of a helper that was stopped along with its parent, or before it: nobody is told of that. */
  const quietly = 'stopped-quietly';
  /** The run that its parent has stopped, which knows of it. */
  const byParent = 'stopped-by-parent';

  function end(row: HelperRow, how: End['how'], trouble: string | null, isStopped = false): void {
    store.inOne(() => {
      const { id, run, beganAt, beganSeq } = row;
      const chat = store.chats.get(id)!;
      const at = now();
      rows.change(id, { state: 'ended', how, endedAt: at, asks: null, stopping: false });
      if (how === 'done' && row.goalId && !row.role) goals.worked(row.goalId, id);
      // Nothing of a helper goes on by itself: its parent decides what becomes of the rest.
      if (chat.goesOnAt !== null) store.chats.change(id, { goesOnAt: null });
      const body = endOf(beganSeq === null ? [] : rows.rowsAfter(id, beganSeq), { run, took: workedIn(beganAt ?? at, at, store.pauses(id)), how, trouble, ...(isStopped && store.settings.get(id, byParent) !== run && { stoppedByPerson: true }) });
      rows.addNews({ id: `${id}.${run}`, helperId: id, kind: 'end', body, at });
      // One that no agent asked for is awaited by none.
      if (isStopped && (row.askedIn === null || [quietly, byParent].some((name) => store.settings.get(id, name) === run))) rows.changeNews(`${id}.${run}`, { told: 'yes' });
    });
    takePlaces();
    tells.tellSoon(row.parentChatId);
    sweep(row.id);
  }

  /** How the present run went, once nothing of it is left to come. */
  function overOf(row: HelperRow, chat: Chat): { how: End['how']; trouble: string | null } | null {
    if (isAtWork(chat) || outbox.hasGiven(row.id)) return null;
    if (!chat.queueHeld && lineOf(row.id).queue.length > 0) return null;
    const its = rows.rowsAfter(row.id, row.beganSeq!);
    const turn = its.findLast((one) => one.kind === 'turn');
    if (!turn) {
      if (!chat.queueHeld) return null;
      const why = its.findLast((one) => one.kind === 'said' && one.body.level === 'warning');
      return { how: row.stopping ? 'stopped' : 'failed', trouble: why?.kind === 'said' ? why.body.text : 'it never began' };
    }
    const { how, error } = turn.body;
    if (how === 'running') return null;
    if (error?.code !== 'limit') return { how, trouble: error?.text ?? null };
    const resetsAt = Math.max(...(chat.limits ?? []).filter((one) => one.blocked).map((one) => one.resetsAt ?? NaN));
    return { how, trouble: Number.isFinite(resetsAt) ? `the limit of its plan is reached until ${new Date(resetsAt).toISOString()}. It is not done` : 'the limit of its plan is reached. It is not done' };
  }

  /** Looks after one helper, by what stands in the store. */
  function tend(row: HelperRow): void {
    if (row.state === 'ended') return sweep(row.id);
    if (row.state !== 'running') return;
    const chat = store.chats.get(row.id)!;
    if (chat.turnId === null && chat.background.length > 0) wakeable.add(row.id);
    else if (chat.turnId !== null) wakeable.delete(row.id);
    tells.tendQuestions(row);
    const over = overOf(row, chat);
    if (!over) return;
    if (wakeable.delete(row.id)) {
      late.add(row.id);
      clock.at(now() + mayWake, () => again(row.id));
    }
    if (late.has(row.id)) return;
    end(row, over.how, over.trouble, over.how === 'stopped' && row.stopping);
  }
  /** Those whose end is believed only a moment from now. */
  const late = new Set<string>();
  function again(helperId: string): void {
    if (isClosed) return;
    late.delete(helperId);
    const row = rows.get(helperId)!;
    if (row.state === 'running') tend(row);
  }

  // ---- The tool that begins

  /** The same call once more, after a restart had cut its answer off. Whoever was told of its end by now means a new task with the same words. */
  const twins = (parent: Chat, asked: string) =>
    rows.ofParent(parent.id).filter((one) => one.asked === asked && one.askedIn === (parent.turnId ?? '') && (one.state !== 'ended' || rows.lastEnd(one.id)?.told === 'no'));

  function standing({ id, name, state, role, ownFolder }: HelperRow): string {
    const { adapter, options, helper } = lineOf(id);
    const its = `"${name}" (${id})`;
    if (state === 'ended') return `${its} has ended already. Its end comes to you as a message, or by helper_wait.`;
    const where = role ? 'It gets a copy of your files as they are when it begins.' : ownFolder ? 'Its folder is its own, made from your last commit when it begins: what you have not committed is not in it, nor files Git ignores.' : 'It works in your folder: leave the files of its task alone meanwhile.';
    const stands = helper!.state === 'waiting' ? `waits its turn, place ${helper!.place}: as many as the person allows work already` : 'works';
    return `${its} ${stands}. ${[adapter, options.model, options.effort && `effort ${options.effort}`].filter(Boolean).join(', ')}, mode "${options.permission}". ${where} Its end comes to you as a message, so do not ask for it: go on, or call helper_wait when nothing else is left to do.`;
  }

  const standings = (all: HelperRow[]) => yes(all.map(standing).join('\n'));

  /**
   * Helpers are off and nothing is added, so there is no level to change: then the mode of the chat says whether the person is asked. `modes`: those
   * of the helpers, for one without a fence reaches further than a chat behind one.
   */
  function goesUnasked(parentId: string, modes: Permission[]): boolean {
    const { projectId, start: began, options: { permission } } = store.chats.get(parentId)!;
    return settings.ofChat(parentId, projectId).level === 'plain' && settings.helpersOf(parentId, projectId).how === 'off' &&
      asksNot.has(permission) && (permission !== 'fenced' || modes.every((one) => one === 'fenced')) &&
      // Begun while helpers were on, its agent was never told to call them only when the person wants it.
      !began?.toolNames.includes('helper_wait') && !asking.isHeld(parentId);
  }

  async function start(parentId: string, input: Input): Promise<Answer> {
    await ports.recovered;
    const parent = caller(parentId);
    const asked = JSON.stringify(input);
    const twice = twins(parent, asked);
    if (twice.length > 0) return standings(twice);
    if (input.to !== undefined && settings.helpersOf(parent.id, parent.projectId).how === 'off' && !goesUnasked(parent.id, [store.chats.get(mine(parentId, input.to).id)!.options.permission])) return no('The person has switched helpers off. Do this work yourself.');
    if (input.to !== undefined) return goOn(parent, mine(parentId, input.to, ' To begin one leave "to" out; "provider" is its agent.'), input, asked);

    const { task, name, role = null, ownFolder = false } = input;
    const goalId = goalOf(store, parent)?.id ?? null;
    if (role && !goalId) return no(`A ${role} looks at the change of a goal, and this chat has none. Open one with goal_open, or leave the role out.`);
    const step = goalId === null ? undefined : chosenAtStep(parent, input);
    const preset = step ? undefined : presetFor(input);
    const wanted = preset && agentsIn(preset);
    checkBudget(goalId, (step ?? wanted)?.length);
    if (ownFolder && !role) {
      const spot = await spotOf(parent.folder);
      if (!spot || !(await commitOf(spot.top, 'HEAD'))) return no('A folder of its own is cut from the last commit, and there is no commit here. Nothing was begun: leave ownFolder out.');
    }
    const all = await Promise.all(wanted ? wanted.map((one) => chosenFor(parent, {}, role !== null, { ...one, name: preset!.name })) : (step ?? [input]).map((one) => chosenFor(parent, one, role !== null)));
    return store.inOne(() => {
      // Sent side by side, the same call is still one.
      const first = twins(parent, asked);
      if (first.length > 0) return standings(first);
      const its = { role, goalId, ownFolder: ownFolder && !role, task, asked, askedIn: parent.turnId ?? '' };
      const names = all.reduce<string[]>((given) => [...given, nameFor(parentId, step && role ? undefined : name, role, given)], []);
      // Together also where some of them might begin at once: the person decides about the whole.
      const isCalled = takeCall(store, parent.id, preset && slugOf(preset));
      if (!isCalled && !goesUnasked(parent.id, all.map(({ chosen }) => chosen.options.permission)) && all.some(({ wider }) => wider)) return asking.ask(parent, all.map(({ chosen, who }, at) => ({ chosen, who, name: names[at]!, its })));
      return standings(all.map(({ chosen }, at) => add(parent, chosen, { ...its, name: names[at]! })));
    });
  }

  /** The same helper gets an answer, a word in between, or its next task. */
  async function goOn(parent: Chat, row: HelperRow, input: Input, asked: string): Promise<Answer> {
    const { task } = input;
    if ([input.role, input.provider, input.ownFolder].some((one) => one !== undefined)) return no(`"${row.name}" keeps its agent, role and folder. Nothing was done: give only "to" and "task", and model or effort to change those.`);
    const isOther = input.model !== undefined || input.effort !== undefined;
    const note = { task, asked, askedIn: parent.turnId ?? '' };
    if (row.state === 'waiting' || row.state === 'starting') return no(`"${row.name}" has not begun yet, so there is nobody to tell.`);
    if (chats.queue.isHeldByPerson(row.id)) return no(`The person has stopped "${row.name}", and messages of theirs wait there. It goes on only when they say so. Ask them, or begin a new helper.`);
    // Before anything else, for a late yes to one that has ended is no new task.
    const its = tells.answerIn(row, task);
    if (row.state === 'running') {
      if (isOther) return no(`"${row.name}" is at work, and its model and effort change only between two tasks. Nothing was done: wait for its end, or stop it with helper_look.`);
      if (its) {
        await chats.questions.answer(row.id, its.askId, its.answer, `the agent of "${parent.title}"`);
        rows.change(row.id, { asked, askedIn: note.askedIn });
        return yes(`"${row.name}" has your answer and goes on.`);
      }
      const { steer } = await abilitiesOf(store.chats.get(row.id)!.adapter);
      store.inOne(() => {
        rows.change(row.id, { asked, askedIn: note.askedIn });
        chats.queue.follow(row.id, { id: newId(), text: task, files: [], from: 'app' }, steer);
      });
      return yes(`"${row.name}" was told. Its end comes when it is through with both.`);
    }
    const chat = store.chats.get(row.id)!;
    if (chat.archivedAt !== null) return no(`The chat of "${row.name}" was put away. Begin a new helper.`);
    checkBudget(row.goalId);
    const delegation = settings.helpersOf(parent.id, parent.projectId);
    // Off, `start` has looked already.
    const isAllowed = delegation.how === 'any' || delegation.how === 'off' || (delegation.how === 'chosen' ? delegation.providers.some((one) => one.adapter === chat.adapter) : chat.adapter === parent.adapter);
    if (!isAllowed) return no(`The person does not allow helpers of ${chat.adapter} any more. Begin a new one.`);
    if (chat.adapter !== parent.adapter && !mayHelp(parent.id, chat.adapter)) return no(notReckoned(chat.adapter));
    if (row.ownFolder && !(await spotOf(chat.folder).catch(() => null))) return no(`The folder of "${row.name}" is gone, so it cannot go on. Begin a new helper.`);
    const other = isOther ? await otherModel(parent, chat, input) : null;
    return store.inOne(() => {
      const current = rows.get(row.id)!;
      if (chats.queue.isHeldByPerson(row.id)) return no(`The person has stopped "${row.name}". It goes on only when they say so. Ask them, or begin a new helper.`);
      if (current.state === 'ended') {
        if (other) store.chats.change(row.id, { options: { ...store.chats.get(row.id)!.options, ...other }, runStale: true });
        nextRun(current, note);
      // The person let it go on meanwhile, with the task it had.
      } else if (current.asked !== asked) return no(`The person has stopped "${row.name}" and let it go on just now, with the task it had. Your task was not given: tell it once it works.`);
      return yes(standing(rows.get(row.id)!));
    });
  }

  /** What it goes on with, within what the person allows. An effort alone is one of the model it has. */
  async function otherModel(parent: Chat, { adapter, options }: Chat, { model = options.model ?? undefined, effort }: Input): Promise<Pick<AgentOptions, 'model' | 'effort'>> {
    const agents = await agentsFor(parent.projectId, [adapter]);
    const now = settings.helpersOf(parent.id, parent.projectId);
    const { options: next } = choose({ delegation: widened(now, parent.adapter, adapter) ?? now, parent: { adapter: parent.adapter, permission: parent.options.permission }, agents, wish: { provider: adapter, model, effort }, isCheck: false });
    return { model: next.model, effort: next.effort };
  }

  /** It waits for a place like any other. Within a transaction. */
  function nextRun(row: HelperRow, note: Pick<HelperRow, 'task' | 'asked' | 'askedIn'>): void {
    rows.change(row.id, { ...note, state: 'waiting', run: row.run + 1, how: null, askedAt: now(), beganAt: null, beganSeq: null, endedAt: null });
    if (row.goalId && row.role) goals.join(row.goalId, row.id, row.role);
    takePlaces();
  }

  // ---- What a person does

  /** "Ask another agent": one reader and one breaker for a goal, who look again when they are asked again. */
  async function check(goalId: string, kind: 'read' | 'tried'): Promise<void> {
    await ports.recovered;
    const role = roles[kind];
    const goal = goals.get(goalId);
    if (goal.endedAt !== null || goal.state === 'landing') throw new Refused('goal-state', 'This goal is over or just landing: there is nothing to look at any more.');
    const parent = store.chats.get(goal.leadChatId)!;
    const its = () => rows.ofParent(parent.id).findLast((one) => one.goalId === goalId && one.role === role && store.chats.get(one.id)!.archivedAt === null);
    const old = its();
    if (old && chats.queue.isHeldByPerson(old.id)) refuse('held', `In the chat "${old.name}" messages wait that you stopped. Send them on or take them back there first.`);
    const chosen = old ? null : (await chosenFor(parent, {}, true)).chosen;
    store.inOne(() => {
      const row = its();
      const note = { task: '', asked: '', askedIn: null };
      if (!row) add(parent, chosen!, { ...note, name: nameFor(parent.id, undefined, role), role, goalId, ownFolder: false });
      else if (row.state === 'ended') nextRun(row, note);
    });
  }

  /** The run in which a helper goes on with a task it had been given before the person stopped it. */
  const goneOn = 'gone-on';
  const isGoneOn = ({ id, run }: HelperRow) => store.settings.get(id, goneOn) === run;
  /** "Go on" at a helper that was stopped: the next run of the same task. A second or late press changes nothing. */
  async function goOnStopped(helperId: string): Promise<void> {
    await ports.recovered;
    const isStopped = () => { const row = rows.get(helperId); return row?.state === 'ended' && row.how === 'stopped'; };
    const row = rows.get(helperId) ?? refuse('no-chat', 'There is no such subagent.');
    if (!isStopped()) return;
    const chat = store.chats.get(helperId)!;
    if (chat.archivedAt !== null || store.chats.get(row.parentChatId)!.archivedAt !== null) refuse('cannot', 'This chat is archived.');
    const goal = row.role && store.goals.get(row.goalId!)!;
    if (goal && (goal.endedAt !== null || goal.state === 'landing')) refuse('moved-on', 'This goal is over or just landing: there is nothing to look at any more.');
    if (isAtWork(chat)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
    if (row.ownFolder && !(await spotOf(chat.folder).catch(() => null))) refuse('cannot', `The folder of this chat is gone: ${chat.folder}`);
    store.inOne(() => {
      if (!isStopped()) return;
      const stopped = rows.get(helperId)!;
      const { run, beganSeq, task, asked, askedIn } = stopped;
      // Told now that it was stopped, its parent would do the work itself.
      if (rows.news(`${helperId}.${run}`)?.told === 'no') rows.changeNews(`${helperId}.${run}`, { told: 'yes' });
      // One that never began has not read its task yet.
      if (beganSeq !== null || isGoneOn(stopped)) store.settings.set(helperId, goneOn, run + 1);
      nextRun(stopped, { task, asked, askedIn });
    });
  }

  /** Also one that waits or is about to begin: it never does then. */
  function stopOne(row: HelperRow): void {
    if (row.state === 'ended') return;
    if (row.state !== 'running') return end(row, 'stopped', null, true);
    rows.change(row.id, { stopping: true });
    chats.queue.stop(row.id);
  }

  function stopAll(parentId: string): void {
    store.inOne(() => {
      const all = rows.ofParent(parentId);
      // Those that wait first, or a place that becomes free begins one of them.
      for (const row of [...all.filter((one) => one.state !== 'running'), ...all.filter((one) => one.state === 'running')]) {
        store.settings.set(row.id, quietly, row.run);
        stopOne(row);
      }
    });
    takePlaces();
    tells.lookAtWaiters(parentId);
  }

  /** What a parent sees of its helpers without waiting for them. */
  async function lookAfter(parentId: string, { helper, stop = false, agents }: Parameters<Helpers['look']>[1]): Promise<Answer> {
    await ports.recovered;
    if (agents !== undefined) return whoMayHelp(store.chats.get(parentId)!, agents);
    if (stop && helper === undefined) return no('Nothing was stopped. Name the helper.');
    const some = helper === undefined ? rows.ofParent(parentId).filter((one) => one.askedIn !== null) : [mine(parentId, helper)];
    if (some.length === 0) return no('You have no helpers.');
    if (stop) return stopFor(some[0]!);
    const most = some.length === 1 ? 6000 : 600;
    return yes(some.map((row) => {
      const { doing, state } = lineOf(row.id);
      const words = row.beganSeq === null ? undefined : rows.rowsAfter(row.id, row.beganSeq).findLast((one) => one.kind === 'words' && one.body.who === 'agent' && !one.parent && one.body.text.trim() !== '');
      const stands = row.state === 'waiting' ? 'waits its turn' : row.state === 'ended' ? `has ended (${row.how})` : state === 'asking' ? 'waits for an answer' : doing ? `works, just now: ${doing.kind} ${doing.text.slice(0, 200)}` : 'works';
      const time = row.state === 'running' && row.beganAt !== null ? `, for ${Math.round(workedIn(row.beganAt, now(), store.pauses(row.id)) / 1000)} s` : '';
      return `"${row.name}" (${row.id}) ${stands}${time}.${words?.kind === 'words' ? ` It said last: ${words.body.text.slice(-most)}` : ''}`;
    }).join('\n\n'));
  }

  async function whoMayHelp({ id, projectId, adapter, options }: Chat, wanted: string): Promise<Answer> {
    const delegation = settings.helpersOf(id, projectId);
    const { how, providers } = delegation;
    const allowed = how === 'chosen' ? providers : [{ adapter, upTo: null }];
    const agents = await agentsFor(projectId, how === 'any' ? undefined : allowed.map((one) => one.adapter));
    const those = agents.filter((one) => one.id === adapter || mayHelp(id, one.id));
    const names = namesOf(those, allowed, wanted);
    // The tool itself names those there were when its agent began: another text would throw the cache of the chat away.
    const order = { delegation, parent: { adapter, permission: options.permission }, agents: those, isCheck: false };
    // Of two that are called alike only the first is ever begun.
    const presets = names.ok && wanted.toLowerCase() === 'all' ? (ports.presets?.() ?? []).filter((one) => presetFor({ task: '', name: slugOf(one) })?.id === one.id && canBegin(one, order)).map(namedOf) : [];
    return presets.length > 0 ? yes(`name, in place of provider and model: ${listOfPresets(presets)}\n\n${names.text}`) : names;
  }

  async function stopFor(row: HelperRow): Promise<Answer> {
    if (row.state === 'ended') return yes(`"${row.name}" has ended already.`);
    store.inOne(() => {
      store.settings.set(row.id, byParent, row.run);
      if (row.state === 'running') {
        rows.change(row.id, { stopping: true });
        // Not as the person's Stop: its parent may give it more to do.
        chats.queue.stop(row.id, true);
      } else end(row, 'stopped', null, true);
    });
    takePlaces();
    return yes(`"${row.name}" is stopped. What it changed so far stays as it is. With helper_start and "to" it goes on.`);
  }

  const levelOf = (chatId: string) => { const chat = store.chats.get(chatId); return chat && settings.ofChat(chatId, chat.projectId).level; };
  const atWork = (parentId: string) => rows.ofParent(parentId).filter((row) => row.state !== 'ended');

  /** Every action of a person goes through here on its way to `work`. */
  async function around(action: Action, work: () => Promise<void>): Promise<void> {
    if (!('chatId' in action) || typeof action.chatId !== 'string') return work();
    const { chatId } = action;
    const row = rows.get(chatId);
    if (action.type === 'stop') {
      if (row && row.state !== 'ended') {
        stopOne(row);
        return takePlaces();
      }
      if (store.settings.get('all', helpersOnStop) !== 'leave') stopAll(chatId);
      return work();
    }
    // A goal takes such a chat to a level without subagents, and those that still work would be cut off from it.
    const losesThem = action.type === 'send' && action.goal && !store.goals.get(action.message.id) && levelOf(chatId) === 'plain';
    if ((action.type === 'archive' && action.archived) || action.type === 'move' || losesThem) {
      const names = atWork(chatId).map((one) => one.name);
      if (names.length > 0) refuse('busy', `These still work for this chat: ${names.join(', ')}. Stop them first, or wait for their end.`);
      if (row?.state === 'starting') refuse('busy', 'This chat is about to begin. Stop it first.');
    }
    if (!row || !['send', 'steer', 'queue-go-on'].includes(action.type)) return work();
    if (row.state === 'waiting' || row.state === 'starting') refuse('busy', `"${row.name}" has not begun yet and waits its turn. Write to it when it works, or stop it.`);
    if (!row.role || row.state !== 'ended') return work();
    // Its copy was thrown away when it ended, and without a folder no agent begins.
    visited.add(chatId);
    try {
      await chats.alone(chatId, async (endRunner) => {
        if (await isThere(row)) return;
        await endRunner();
        const { folder } = await copyFor(rows.get(chatId)!, store.chats.get(row.parentChatId)!.folder);
        rows.change(chatId, { made: madeOf(folder) });
      });
      await work();
    } finally {
      visited.delete(chatId);
    }
  }
  const isThere = async ({ made }: HelperRow) => made?.folder != null && (await spotOf(made.folder).then(() => true, () => false));

  /** The copy a check has worked in goes when nobody works in it. */
  function sweep(helperId: string): void {
    const row = rows.get(helperId)!;
    if (!isReady || isClosed || row.state !== 'ended' || !row.role || !row.made?.folder || sweeping.has(helperId) || visited.has(helperId) || chats.isBusy(helperId)) return;
    sweeping.add(helperId);
    const work = chats.alone(helperId, async (endRunner) => {
      const its = rows.get(helperId);
      // Its chat may have been deleted meanwhile.
      if (its?.state !== 'ended' || !its.made?.folder || visited.has(helperId) || chats.isBusy(helperId)) return;
      await endRunner();
      await throwAway({ from: store.chats.get(its.parentChatId)!.folder, home, name: its.made.name });
      rows.change(helperId, { made: { ...its.made, folder: null } });
    });
    meanwhile(`Taking away the copy of ${helperId}`, work.finally(() => sweeping.delete(helperId)));
  }

  /** Takes the own folder of a helper away once nothing in it could be lost, or when the person agreed to just this loss (`loss.token`). Its branch goes only when it has landed. */
  async function removeFolder(helperId: string, agreed: string | undefined): Promise<Removed> {
    const row = rows.get(helperId) ?? refuse('no-chat', 'There is no such subagent.');
    const folder = row.ownFolder && !row.role ? row.made?.folder : null;
    if (!folder) return refuse('cannot', `"${row.name}" has no folder of its own.`);
    return chats.alone(helperId, async (endRunner) => {
      if (rows.get(helperId)!.state !== 'ended' || chats.isBusy(helperId)) refuse('busy', `"${row.name}" is still at work. Stop it first, or wait for its end.`);
      const parent = store.chats.get(row.parentChatId)!;
      await endRunner();
      const removed = await removeWorktree(folder, { branch: `goal/${row.made!.name}`, into: [parent.branch ?? 'HEAD'], agreed });
      if (removed.gone) rows.change(helperId, { made: { ...row.made!, folder: null } });
      return removed;
    });
  }

  // ---- What moves it

  function heard({ chats: changed, goals: changedGoals, rows: changedRows }: Change): void {
    if (!isReady || isClosed) return;
    for (const chatId of new Set([...changed, ...changedRows.map((one) => one.chatId)])) {
      const row = rows.get(chatId);
      if (row) {
        signs.set(chatId, now());
        tend(row);
      } else if (rows.ofParent(chatId).length > 0) tells.tendParent(chatId);
    }
    if (changedGoals.length === 0) return;
    takePlaces();
    for (const parentId of rows.owed()) tells.tellSoon(parentId);
  }

  /** Who may work and who may answer hangs on settings too. */
  function settingsHeard(): void {
    takePlaces();
    if (isReady && !isClosed) for (const row of rows.atWork()) if (row.state === 'running') tells.tendQuestions(row);
  }

  /** Once a minute while somebody works: who gives no sign, and which question nobody answers. */
  function everyMinute(): void {
    callOff = clock.at(now() + minute, () => {
      if (isClosed) return;
      for (const row of rows.atWork()) {
        if (row.state !== 'running') continue;
        tells.passOld(row, patience);
        const last = signs.get(row.id) ?? now();
        signs.set(row.id, last);
        if (row.asks !== null || now() - last < (hasOnlyLeft(store.chats.get(row.id)!) ? leftPatience : patience)) continue;
        rows.addNews({ id: `${row.id}.s${store.chats.get(row.id)!.seq}`, helperId: row.id, kind: 'silent', body: last, at: now() });
        tells.tellSoon(row.parentChatId);
      }
      for (const parentId of rows.owed()) tells.tellSoon(parentId);
      everyMinute();
    });
  }

  const deaf = [store.onChange(heard), ports.onNews(settingsHeard)];
  // Not before the chats know what became of their turns.
  void ports.recovered.then(() => {
    if (isClosed) return;
    isReady = true;
    for (const row of rows.atWork()) row.state === 'starting' ? launch(row.id) : tend(row);
    for (const row of rows.checks()) sweep(row.id);
    for (const row of rows.unbegun()) meanwhile(`Taking away the folder of ${row.id}`, chats.alone(row.id, () => unmake(row)));
    for (const parentId of rows.owed()) {
      tells.tendParent(parentId);
      tells.tellSoon(parentId);
    }
    takePlaces();
    everyMinute();
  }, () => {});

  async function wait(parentId: string, input: Parameters<Helpers['wait']>[1], gone: AbortSignal): Promise<Answer> {
    await ports.recovered;
    caller(parentId);
    return tells.wait(parentId, input.helpers?.map((name) => mine(parentId, name).id) ?? null, input.all ?? false, gone);
  }

  return {
    start,
    wait,
    look: lookAfter,
    answer: asking.answer,
    /** The names of those that an agent has at work. */
    atWork: (parentId: string): string[] => atWork(parentId).filter((row) => row.askedIn !== null).map((row) => row.name),
    check,
    goOn: goOnStopped,
    stopAll,
    removeFolder,
    around,
    /** Lets go of who waits, and comes back when nothing of ours is being done. The helpers go on. */
    async close(): Promise<void> {
      isClosed = true;
      callOff();
      for (const off of deaf) off();
      tells.close();
      while (working.size > 0) await Promise.all(working);
    },
  };
}
