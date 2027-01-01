import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { RequestError, type ContentBlock, type PromptResponse, type RequestPermissionRequest, type SessionUpdate } from '@agentclientprotocol/sdk';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../protocol/commands.ts';
import type { Act, AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { orderIn } from '../../protocol/orders.ts';
import { bringsOf, hasOurName, leftOut, mayLoad } from '../brings.ts';
import { personsHome } from '../accounts.ts';
import { wantsClosed } from '../closed.ts';
import type { Abilities, LiveAgent } from '../contract.ts';
import { fenceWith, inFence, isWithin } from '../fence.ts';
import { realPlace } from '../guarded.ts';
import { printedOf } from '../printed.ts';
import { processesBelow, signal } from '../processes.ts';
import { openAsking } from './asking.ts';
import { follow, isWorking, newCourse, type Happening, type Used } from './events.ts';
import { environmentFor, programOf, storeWords } from './find.ts';
import { openHands } from './hands.ts';
import { modeFor, modeNamed, planOf, settingsOf, settle, type Settings } from './models.ts';
import { fieldsOf, trouble, type Fields, type Profile } from './profile.ts';
import { blocksOf, early, usedBy, usedSince } from './prompts.ts';
import { learn, meaningOf, openSession, serversFor, setterFor, signIn, type Opened } from './session.ts';
import { atMost, limits, openWire, type Wire } from './wire.ts';

export interface Times {
  /** After this an agent that does not answer a stop is ended. */
  stopMs: number;
  /** A turn the agent began itself has no end of its own: this long after its last words it counts as over. */
  quietMs: number;
  /** How long it may take to leave. */
  leaveMs: number;
  watchMs: number;
  /** A command that should be asked for and was not after so long runs all the same, by a rule of the agent's own. */
  askMs: number;
}
export const usual: Times = { stopMs: 10_000, quietMs: 5_000, leaveMs: 3_000, watchMs: 2_000, askMs: 1_000 };

interface Live { wire: Wire; settings: Settings; /** Processes the agent has when nothing runs. */ atRest: Set<number> }
interface Turn {
  began: number; open: number; stopping: boolean; answers: PromptResponse[]; error: unknown; granted: Act[]; timer?: NodeJS.Timeout;
  /** What it says last while it plans is its plan. Null: this turn makes none. */
  plan: { itemId: string; text: string; file?: string } | null;
  /** The person is asked whether to do it: the turn is over once they have answered. */
  planAsk?: string;
  /** What the session had used before (`Profile.usedSoFar`). */
  before?: Used | null;
  /** It is an order, and what is told ahead did not go with it (`Profile.oneText`). */
  waits?: boolean;
  /** Another turn ran in the session when this one was sent, such as one of a window of the agent itself, and it waits behind that. */
  isBehind?: boolean;
}
interface Waiting { message: Outgoing; /** The person's words with a refusal: they stand with the answer already. */ isNote?: boolean }

/** The last words of the agent itself, and the file it writes its plan into. */
export function planAfter(plan: NonNullable<Turn['plan']>, event: AgentEvent, { planFile }: Profile): NonNullable<Turn['plan']> {
  if (event.type === 'words' && event.who === 'agent' && !event.parent) return { ...plan, itemId: event.itemId, text: (event.itemId === plan.itemId ? plan.text : '') + (event.add ?? '') };
  const file = planFile && event.type === 'act' && event.act.kind === 'change' ? event.act.files.findLast(({ path: at }) => planFile.test(at)) : undefined;
  return file ? { ...plan, file: file.path } : plan;
}
export function wordsOf({ text, file }: NonNullable<Turn['plan']>): string {
  if (file && (statSync(file, { throwIfNoEntry: false })?.size ?? Infinity) < 1_000_000) return readFileSync(file, 'utf8').trim() || text.trim();
  return text.trim();
}

export async function openAcp(profile: Profile, abilities: Abilities, start: StartInput, tell: (event: AgentEvent) => void, times: Times = usual): Promise<LiveAgent> {
  if (!statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (start.resume?.upTo !== undefined) throw trouble('cannot-cut', `${profile.label} cannot go back to an earlier point of a chat.`);

  /** Its work goes on without its process (`Profile.turnLeft`). */
  const isService = profile.turnLeft !== undefined;
  const base = environmentFor(start.environment);
  const folders = [start.folder, ...start.moreFolders].flatMap((folder) => [folder, statSync(folder, { throwIfNoEntry: false }) ? realpathSync(folder) : folder]);
  const run = newId();
  let course = newCourse(run);
  let options: AgentOptions = start.options;
  /** What to go on with when a plan is agreed to. */
  let beforePlan: Permission = options.permission !== 'plan' ? options.permission : abilities.permissions.includes('ask') ? 'ask' : 'edits';
  let live: Live | null = null;
  /** With what its process was begun. */
  let livesIn = base;
  let first: Settings = {};
  let sessionId = '';
  /** Nothing was said in this session yet: there is nothing to go on with. */
  let isFresh = !start.resume;
  /** What is told ahead lies there while it waits (`Profile.oneText`): the chat may rest before a message comes that it can go with, and then the core takes it for told. */
  const waitingAt = (session: string) => (profile.oneText && start.outputs ? path.join(start.outputs, `ahead-${session.replace(/[^\w-]/g, '_')}.txt`) : null);
  const waitedAt = start.resume && !start.resume.asNew ? waitingAt(start.resume.agentSession) : null;
  const waited = waitedAt && existsSync(waitedAt) ? readFileSync(waitedAt, 'utf8') : '';
  // The core tells it again after a turn that came to nothing, such as an order that failed.
  let preface = [
    waited, ...[(start.prefaceTold ?? start.resume !== null) ? null : start.preface, start.told].filter((text) => text && !waited.includes(text)),
  ].filter(Boolean).join('\n\n') || null;
  let needsNew = false;
  let isOpening = false;
  /** What a session said of its settings while it was being opened. */
  let saidEarly: { session: unknown; settings: Settings } | null = null;
  /** Hears of settings the agent changed by itself. */
  let settingsCame = () => {};
  /** A start that is under way: whoever needs the agent meanwhile waits for the same one. */
  let coming: Promise<Live> | null = null;
  let closing: Promise<void> | null = null;
  let turn: Turn | null = null;
  let queue: Waiting[] = [];
  let quietTimer: NodeJS.Timeout | undefined;
  let watchTimer: NodeJS.Timeout | undefined;
  let askTimer: NodeJS.Timeout | undefined;
  let scratch: string | null = null;
  let isTalking = false;
  const watched = new Map<string, number[]>();
  /** A turn of this session was lost there: until it is given up, every message is only answered with the way to do that. */
  let isLocked = false;
  /** `Profile.editsFreely`, of this session or the one it was branched from. */
  let isFree = false;
  /** The effort this model does not have, once it was said. */
  let lacking = '';

  /** Before anything is started: a permission it does not have, or one that would promise to ask where it never does. */
  const insistOn = (permission: Permission, session: string | undefined) => {
    if (!abilities.permissions.includes(permission)) throw trouble('no-permission', `${profile.label} has nothing for the chosen permission.`);
    if (permission === 'ask' && session && (isFree || profile.editsFreely?.(session, base))) {
      throw trouble('no-permission', `This chat was made in ${profile.label} itself, where edits never ask. Choose "Edit files", or begin a new chat.`);
    }
  };
  if (isService) insistOn(options.permission, start.resume?.agentSession);
  const insistOnWords = ({ text }: Outgoing) => {
    const word = profile.notPassed?.exec(text)?.[0].trim();
    if (word) throw trouble('cannot', `"${word}" was not sent to ${profile.label}. Begin a new chat, or choose the permission, in CinderTrack itself.`);
  };
  /** Without them a turn has no count, and that is all. */
  const usedNow = (): Used | null => {
    try { return profile.usedSoFar?.(sessionId, base) ?? null; } catch { return null; }
  };
  /**
   * shortcut: a turn that has waited behind another counts as such to its end, for nobody says when its own work begins; and one that begins over there between
   * this look and the sending, some milliseconds, is not seen. Once the agent says whose turn a request is about, ask that.
   */
  const isAtWork = (): boolean => {
    try { return profile.turnLeft?.(sessionId, base) === 'running'; } catch { return true; }
  };

  const hear = (happening: Happening) => {
    if (closing) return;
    const [next, events] = follow(course, happening, profile);
    course = next;
    events.forEach(tell);
    for (const event of events) {
      if (event.type === 'words' || event.type === 'act' || event.type === 'thought') isTalking = event.type === 'words';
      if (turn?.plan) turn.plan = planAfter(turn.plan, event, profile);
    }
    watch();
  };
  const say = (key: string, level: 'info' | 'warning', text: string) => hear({ type: 'aside', aside: { type: 'said', key, level, text }, at: Date.now() });

  /** Looks after what has no end of its own: turns the agent began, and commands in the background. */
  const watch = () => {
    clearTimeout(quietTimer);
    if (!turn && course.turn?.woken && !asking.isOpen && !isWorking(course)) {
      if (queue.length) return void setImmediate(() => { if (!turn && course.turn?.woken) endWoken('done'); });
      // Behind an act the model is thinking about its result; behind words it is most likely done.
      quietTimer = setTimeout(() => endWoken('done'), isTalking ? times.quietMs : times.quietMs * 12);
    }
    // While it asks for one, the others wait behind it.
    if (asking.isOpen || ![...course.calls.values()].some((held) => held.waits)) {
      clearTimeout(askTimer);
      askTimer = undefined;
    } else askTimer ??= setTimeout(() => { askTimer = undefined; hear({ type: 'unasked' }); }, times.askMs);
    const commands = course.background.filter((item) => item.kind === 'command');
    for (const id of watched.keys()) if (!commands.some((item) => item.id === id)) watched.delete(id);
    for (const item of commands) {
      if (watched.has(item.id)) continue;
      const others = new Set([...watched.values()].flat());
      const pid = item.pid ?? hands.pidOf(item.id);
      const below = live?.wire.child.pid ? processesBelow(live.wire.child.pid).filter((one) => !live?.atRest.has(one) && !others.has(one)) : [];
      watched.set(item.id, pid === undefined ? below : [pid]);
    }
    if (watched.size) watchTimer ??= setInterval(() => {
      // What holds the turn has its end told by the agent.
      for (const [id, pids] of [...watched]) if (!course.background.some((item) => item.id === id && item.holdsTurn) && !pids.some((pid) => signal(pid, 0))) hear({ type: 'ended', backgroundId: id });
    }, times.watchMs);
    else {
      clearInterval(watchTimer);
      watchTimer = undefined;
    }
  };

  const isStopped = () => closing !== null || turn?.stopping === true;
  const { closed = [] } = start;
  const asking = openAsking(profile, folders, start.skills.map((skill) => skill.folder), start.agreed ?? [], (act) => wantsClosed(closed, act, { folder: start.folder, home: personsHome(base), ownHome: base.HOME, permission: options.permission }), {
    hear, tell, isStopped,
    isOurTurn: () => turn !== null && turn.open > 0 && !turn.isBehind,
    course: () => course,
    permission: () => options.permission,
    granted: () => turn?.granted ?? [],
    note: (text) => queue.unshift({ message: { id: newId(), text, files: [] }, isNote: true }),
    changed: () => watch(),
    // shortcut: of an agent whose settings we cannot find the name of a tool is believed, until we know its places.
  }, profile.places && hasOurName(profile.places, start.folder, { home: personsHome(base), environment: base }) ? [] : start.tools?.names);
  const hands = openHands([start.folder, ...start.moreFolders], base, closed, asking.may);
  /** Our own hands stand outside a fence, so in one they do nothing. */
  const isFenced = start.options.permission === 'fenced';

  const asked = async (method: string, params: Fields): Promise<unknown> => {
    // It belongs to a turn before this process. An error answers nothing there, where a "cancelled" would.
    if (isService && isOpening) throw new RequestError(-32000, 'Nobody is here to answer');
    if (method === 'session/request_permission') return asking.permission(params as unknown as RequestPermissionRequest);
    if (method === 'elicitation/create') return asking.question(params);
    const served = profile.hands && !isFenced ? hands.serve(method, params) : null;
    if (!served) throw RequestError.methodNotFound(method);
    return served;
  };

  // What the agent tells.

  /** It stands at another model than the one that was chosen. */
  const hasOtherModel = () => options.model !== null && live?.settings.model !== undefined && live.settings.model.now !== options.model;

  /** It changed something by itself, such as leaving a mode for planning. */
  const changed = (settings: Settings) => {
    const before = live!.settings;
    live!.settings = settings;
    settingsCame();
    const isOther = (what: keyof Settings) => before[what] !== undefined && settings[what] !== undefined && before[what].now !== settings[what].now;
    const news: { model?: string; effort?: string; permission?: Permission } = {};
    if (hasOtherModel()) {
      // The person chose another one, which it is told again before the next message (`apply`).
      const nameOf = (value: string) => settings.model!.offers.find((one) => one.value === value)?.name ?? value;
      if (isOther('model') && (turn || course.turn)) say('model', 'warning', `${profile.label} works with the model ${nameOf(settings.model!.now)} in this turn, although ${nameOf(options.model!)} was chosen.`);
    } else {
      if (isOther('model')) news.model = settings.model!.now;
      if (isOther('effort')) news.effort = settings.effort!.now;
    }
    if (isOther('mode')) {
      const mode = settings.mode!.now;
      const permission = mode === modeNamed(profile, options.permission) ? options.permission : profile.standsFor?.[mode] ?? (Object.entries(profile.modes) as [Permission, string][]).find(([, value]) => value === mode)?.[0];
      if (permission) news.permission = isFenced && permission === 'free' ? 'fenced' : permission;
      else say('mode', 'warning', `${profile.label} works in its mode "${mode}" until the next message.`);
    }
    if (!Object.keys(news).length) return;
    options = { ...options, ...news };
    if (!closing) tell({ type: 'options', ...news });
  };

  const told = (method: string, params: Fields) => {
    // While a session is opened it tells its past: those rows are here already.
    if (isOpening) {
      const update = fieldsOf(params.update);
      if (update.sessionUpdate === 'config_option_update') saidEarly = { session: params.sessionId, settings: settingsOf(update) };
    }
    // While it closes its session, before a new process, it still tells of it.
    if (closing || isOpening || (isService && !live)) return;
    if (method === 'elicitation/complete') return asking.complete(params.elicitationId);
    if (method !== 'session/update') {
      for (const aside of profile.childNote?.(method, params) ?? []) {
        if (aside.type !== 'failed') hear({ type: 'aside', aside, at: Date.now() });
        else if (turn) turn.error = new RequestError(aside.code, aside.text);
        else say('failed', 'warning', aside.text);
        // Its model has answered again, such as another one in its place.
        if (aside.type === 'used' && !aside.aside && turn) turn.error = null;
      }
      return;
    }
    if (params.sessionId !== sessionId) return;
    const heard = profile.heard ? profile.heard(fieldsOf(params.update), course.folding) : fieldsOf(params.update);
    const its = heard && asking.hear(heard);
    if (typeof its?.sessionUpdate !== 'string') return;
    const update = its as unknown as SessionUpdate;
    if (update.sessionUpdate === 'config_option_update') return changed(settingsOf(update, live?.settings));
    if (update.sessionUpdate === 'current_mode_update') {
      const mode = live?.settings.mode;
      return mode && changed({ ...live!.settings, mode: { ...mode, now: update.currentModeId } });
    }
    // A terminal of ours is only named: its words are here.
    if ((update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') && update.content?.some((part) => part.type === 'terminal')) {
      const words = update.content.flatMap((part) => (part.type === 'terminal' ? [{ type: 'content' as const, content: { type: 'text' as const, text: hands.textOf(part.terminalId) } }] : []));
      hear({ type: 'update', update: { ...update, content: [...update.content, ...words] }, at: Date.now() });
    } else hear({ type: 'update', update, at: Date.now(), ...(profile.asksForCommands && !['free', 'fenced'].includes(options.permission) && { asksFirst: true }) });
    if (turn && !turn.open && profile.tailMs) waitForTail(turn);
  };

  // The agent's process and its session.

  const untilOffered = async ({ wire }: Live) => {
    const wanted = profile.modesComeLate && modeNamed(profile, options.permission);
    const isOffered = () => live?.wire !== wire || !wanted || live.settings.mode?.offers.some(({ value }) => value === wanted);
    if (isOffered()) return;
    if (saidEarly?.session === sessionId) live!.settings = { ...live!.settings, ...saidEarly.settings };
    let timer: NodeJS.Timeout | undefined;
    const came = new Promise<void>((resolve) => {
      settingsCame = () => { if (isOffered()) resolve(); };
      settingsCame();
      // Then it is said that the mode is not there.
      timer = setTimeout(resolve, limits.session);
    });
    await Promise.race([came, wire.gone]);
    clearTimeout(timer);
    settingsCame = () => {};
  };

  /** Where our own data lies in a folder the agent may read in without a word, it may not decide by itself either: a command that only reads would go unasked. To Copilot `/tmp` is one too. */
  const holdsOurs = [start.folder, ...start.moreFolders, os.tmpdir(), '/tmp'].some((place) => start.closed?.some(({ folder }) => isWithin(realPlace(place) ?? place, realPlace(folder) ?? folder)));
  const careful: Profile = profile.leaves && holdsOurs ? { ...profile, leaves: { otherwise: profile.leaves.otherwise } } : profile;
  /** Where nothing is ours to set, no mode stands for a permission. */
  const withModes = () => (isFree ? { ...careful, modes: {} } : careful);
  const apply = async () => {
    if (isLocked) return;
    const now = live!;
    const before = now.settings.model?.now;
    const set = setterFor(now.wire, sessionId, () => now.settings, isService);
    await settle(now.settings, options, first, withModes(), async (setting, value) => (now.settings = await set(setting, value)));
    if (now.settings.model?.now !== before && !closing) tell({ type: 'identity', agentSession: sessionId, model: now.settings.model!.now });
    // Its files do not say which model has which effort, so one was offered that may not be there.
    const { model, effort } = now.settings;
    const isLacking = profile.models && options.effort && effort && effort.now !== options.effort ? `${model?.now} ${options.effort}` : '';
    if (isLacking && isLacking !== lacking) say('effort', 'warning', `${profile.label} does not offer the effort "${options.effort}" for this model and goes on with "${effort!.now}".`);
    lacking = isLacking;
  };

  const write = (name: string, text: string) => {
    const folder = start.scratch ?? (scratch ??= mkdtempSync(path.join(os.tmpdir(), 'cindertrack-')));
    writeFileSync(path.join(folder, name), text, { mode: 0o600 });
    return path.join(folder, name);
  };

  /** Where the work is done elsewhere, only this ends it: to end the process would only close a window of it. */
  const letGo = async (wire: Wire, session = sessionId) => {
    if (isService && session) await atMost(times.leaveMs, wire.request('session/close', { sessionId: session }).catch(() => { /* It is closed already, or its process is gone. */ }));
  };

  const begin = async (resume: StartInput['resume']): Promise<Live> => {
    const [program, ...words] = programOf(profile, base);
    // From here on another change needs another process.
    needsNew = false;
    const brought = profile.places ? bringsOf(profile.places, start.folder, { home: personsHome(base), environment: base }) : [];
    const isBare = !mayLoad(brought, start.agreed);
    if (isBare && !profile.canBeBare) throw trouble('not-agreed', `${profile.label} cannot leave out what this folder brings along, and nobody has agreed to it here: ${[...new Set(brought.map(({ file }) => file))].join(', ')}. Agree to it, or choose another agent.`);
    const kept = resume && (await profile.keepsOther?.(resume.agentSession, options, base));
    if (kept) throw trouble('no-permission', `${profile.label} keeps the permission this chat was begun with in its own program (${kept}), and that is another than the chosen one. Choose the one that is meant by it, or begin a new chat.`);
    const context = { start, options, environment: base, isBare, write };
    const extra = profile.start?.(context) ?? {};
    isFree ||= resume !== null && (profile.editsFreely?.(resume.agentSession, base) ?? false);
    const own = (!isFree && profile.ownServers?.(context)) || { servers: [], leftOut: [] };
    const leftNow = () => (resume && !resume.asNew ? (profile.turnLeft?.(resume.agentSession, base) ?? null) : null);
    const fence = isFenced ? fenceWith(start, profile.ownData!({ home: base.HOME ?? os.homedir(), environment: base })) : undefined;
    const environment = environmentFor(fence ? inFence(fence, base) : base, extra.environment);
    livesIn = environment;
    isOpening = true;
    const wire = await openWire(program, [...words, ...storeWords(profile, resume?.agentSession, base), ...(extra.words ?? []), ...(start.moreArgs ?? [])], { folder: start.folder, environment, fence }, { asked, told }, profile);
    try {
      learn(abilities, wire.answer, profile);
      await signIn(wire, profile);
      const servers = isFree ? (start.tools ? null : []) : serversFor(start.tools, wire.answer, profile);
      const open = (more: typeof own.servers, ours = servers ?? []) => openSession(wire, { folder: start.folder, moreFolders: start.moreFolders, servers: [...ours, ...more], resume }, profile);
      /** With nothing named, nothing is changed over there. And a service that had died is started by it, and only then says what it lost. Null: no turn is left any more. */
      const openAsItIs = async (): Promise<Opened | null> => {
        const its = await open([], []);
        const left = leftNow();
        if (left === 'running') throw trouble('busy', `${profile.label} is still at work on the last turn of this chat. Its answer comes here when it is done.`);
        isLocked = left === 'lost';
        return isLocked ? its : null;
      };
      isLocked = false;
      const opened = (leftNow() && (await openAsItIs())) || (await open(own.servers).catch(async (error) => {
        // A turn began there a moment ago: no server is to blame.
        if (profile.busy?.test(meaningOf(error, profile).message)) return (await openAsItIs()) ?? open(own.servers);
        // One server that does not start can cost the whole session. Then it goes without the person's own. Those we name to a service are ours.
        if (isService || !own.servers.length || !(error instanceof RequestError || error?.code === 'session-gone')) throw error;
        own.leftOut.push(...own.servers.map((server) => server.name));
        return open([]);
      }));
      isOpening = false;
      const isSame = opened.sessionId === sessionId;
      sessionId = opened.sessionId;
      if (opened.isNew) first = opened.settings;
      live = { wire, settings: opened.settings, atRest: new Set(processesBelow(wire.child.pid!)) };
      if (!isSame) tell({ type: 'identity', agentSession: sessionId, ...(opened.settings.model && { model: opened.settings.model.now }) });
      await untilOffered(live);
      // Until this comes back nobody can answer a question about a setting.
      if (!isService) await apply();
      if (planOf(opened.settings.mode) && !abilities.permissions.includes('plan')) {
        abilities.permissions = [...abilities.permissions, 'plan'];
        abilities.asks = [...abilities.asks, 'plan'];
      }
      if (!isSame) {
        if (own.leftOut.length) say('servers', 'warning', `Without these MCP servers, which do not start: ${own.leftOut.join(', ')}`);
        if (isBare) say('bare', 'info', leftOut(profile.label, brought.map(({ file }) => file)));
        if (isFree) say('edits', 'warning', `In this chat ${profile.label} edits files without asking, also outside the project.`);
        if (servers === null) say('tools', 'warning', `${profile.label} cannot reach the tools of CinderTrack.`);
        if (start.moreFolders.length && !profile.foldersAtStart && !wire.answer.agentCapabilities?.sessionCapabilities?.additionalDirectories) {
          say('folders', 'warning', `${profile.label} works only in ${start.folder}.`);
        }
        if (options.permission === 'ask' && profile.modes.ask === undefined && !profile.start) {
          say('rules', 'info', `${profile.label} decides by its own settings what it asks for.`);
        }
      }
      if (closing) throw trouble('agent-gone', `${profile.label} is closed`);
      void wire.gone.then((text) => { if (live?.wire === wire) crashed(text); });
      return live;
    } catch (error) {
      live = null;
      await letGo(wire, sessionId || resume?.agentSession);
      await wire.close(0);
      throw meaningOf(error, profile);
    } finally {
      isOpening = false;
    }
  };

  const leave = async (patienceMs: number) => {
    const wire = live?.wire;
    live = null;
    if (wire) await letGo(wire);
    await Promise.all([wire?.close(patienceMs), hands.endAll()]);
  };

  /** The agent, with a new process if it has none or needs one, going on with the same session. */
  const ready = async (): Promise<Live> => {
    while (coming) await coming;
    // The lost turn was given up: only now can the session be told what is ours.
    if (isLocked && profile.turnLeft!(sessionId, base) !== 'lost') needsNew = true;
    if (live && !needsNew) return live;
    coming = renew().finally(() => (coming = null));
    return coming;
  };
  const renew = async (): Promise<Live> => {
    if (live) {
      const lost = course.background;
      if (lost.length) say('restart', 'warning', `${profile.label} had to begin anew for the change. What ran in the background has ended: ${lost.map((item) => item.title).join(', ')}`);
      await leave(times.leaveMs);
      for (const item of lost) hear({ type: 'ended', backgroundId: item.id });
    }
    return begin(isFresh ? null : { agentSession: sessionId, asNew: false });
  };

  const crashed = (text: string) => {
    live = null;
    void hands.endAll();
    if (closing) return;
    asking.withdraw();
    for (const item of course.background) hear({ type: 'ended', backgroundId: item.id });
    if (turn) finish(turn.stopping ? 'stopped' : 'failed', { code: 'agent-gone', text });
    else if (course.turn) endWoken('failed', { code: 'agent-gone', text });
  };

  // Turns.

  const next = () => {
    if (closing || turn || !queue.length) return;
    void beginTurn(queue.shift()!);
  };
  const endWoken = (how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }) => {
    asking.withdraw();
    hear({ type: 'over', how, ...(error && how === 'failed' && { error }) });
    next();
  };
  const finish = (how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }) => {
    const over = turn!;
    clearTimeout(over.timer);
    asking.withdraw();
    if (over.planAsk) tell({ type: 'ask-over', askId: over.planAsk, answer: null });
    void hands.endAll(new Set(course.background.map((item) => item.id)));
    const model = live?.settings.model?.now;
    const used = profile.tellsEachUse ? null : profile.usedSoFar ? usedSince(over.before ?? null, usedNow(), model) : usedBy(over.answers, model);
    hear({ type: 'over', how, ...(error && how === 'failed' && { error }), ...(used && { used }) });
    turn = null;
    next();
  };
  const conclude = (mine: Turn) => {
    // Late words can come while the person still reads the plan.
    if (mine.planAsk) return;
    if (mine.stopping) return finish('stopped');
    if (mine.error) {
      const { code, message } = meaningOf(mine.error, profile, () => profile.whyNotLetIn?.(sessionId, mine.began, base));
      const fail = () => finish('failed', { code, text: [message, profile.afterFailure].filter(Boolean).join(' ') });
      if (code !== 'limit' || !profile.tellsEachUse || !profile.limits) return fail();
      // What its last answer said of the plan is older than this, and the chat waits for the time that is told here.
      return void profile.limits.read(base).then(({ limits: now }) => { if (now.length && !closing) tell({ type: 'limits', limits: now }); }, () => {})
        .then(() => { if (turn === mine) { if (mine.stopping) finish('stopped'); else fail(); } });
    }
    const reason = mine.answers.at(-1)?.stopReason;
    if (reason === 'cancelled') return finish(course.turn?.refused ? 'done' : 'stopped');
    if (reason && reason !== 'end_turn') say('early', 'warning', early[reason] ?? `${profile.label} ended early: ${reason}`);
    // The protocol has no word for a plan that is ready.
    const plan = options.permission === 'plan' && mine.plan && !course.turn?.refused && (!reason || reason === 'end_turn') ? wordsOf(mine.plan) : '';
    if (!plan) return finish('done');
    mine.planAsk = newId();
    tell({ type: 'ask', askId: mine.planAsk, ask: { kind: 'plan', text: plan } });
  };
  const answerPlan = (mine: Turn, answer: Answer) => {
    if (answer.kind !== 'plan') throw trouble('bad-answer', 'A plan is agreed to or sent back');
    const note = answer.note?.trim();
    const text = [answer.agreed && 'Implement the plan.', note].filter(Boolean).join('\n\n');
    if (text) queue.unshift({ message: { id: newId(), text, files: [] }, isNote: true });
    tell({ type: 'ask-over', askId: mine.planAsk!, answer });
    delete mine.planAsk;
    if (answer.agreed && options.permission === 'plan') {
      options = { ...options, permission: beforePlan };
      needsNew ||= profile.onlyAtStart?.includes('permission') ?? false;
      tell({ type: 'options', permission: beforePlan });
    }
    finish('done');
  };
  const waitForTail = (mine: Turn) => {
    clearTimeout(mine.timer);
    mine.timer = setTimeout(() => { if (turn === mine) conclude(mine); }, profile.tailMs);
  };
  const answered = (mine: Turn, answer: PromptResponse | null, error?: unknown) => {
    // When the process is gone, `crashed` ends the turn.
    if (turn !== mine || (error as { code?: unknown } | undefined)?.code === 'agent-gone') return;
    mine.open -= 1;
    if (answer) mine.answers.push(answer);
    else mine.error ??= error;
    // Of an agent that takes a second prompt into the turn, the first can be answered while the work goes on.
    if (mine.open) return;
    if (profile.tailMs && !mine.error && !mine.stopping) waitForTail(mine);
    else conclude(mine);
  };
  const keepWaiting = () => {
    const file = waitingAt(sessionId);
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, preface!, { mode: 0o600 });
  };
  const wasTold = () => {
    if (preface === null) return;
    preface = null;
    const file = waitingAt(sessionId);
    if (file) rmSync(file, { force: true });
  };
  /** `isOrder`: it went as an order to steer, which has an answer of its own. */
  const prompt = (mine: Turn, { wire }: Live, blocks: ContentBlock[], isOrder = false) => {
    mine.open += 1;
    isFresh = false;
    wire.request<PromptResponse>('session/prompt', { sessionId, prompt: blocks }).then((answer) => {
      // After an error, such as signed out, nobody knows whether the agent kept it: it is told again.
      if (turn === mine && !isOrder && !mine.waits) wasTold();
      // What is still open is an order that came too late: over there it is a turn of its own, and one of another window may stand before it.
      if (!isOrder && mine.open > 1) mine.isBehind = true;
      answered(mine, answer);
    }, (error) => {
      if (!isOrder || error?.code === 'agent-gone') return answered(mine, null, error);
      // The turn itself goes on without it.
      if (turn === mine && !mine.stopping) say('steer', 'warning', `${profile.label} did not take what was said into this turn: ${meaningOf(error, profile).message}`);
      answered(mine, null);
    });
  };
  const beginTurn = async ({ message, isNote }: Waiting, folding = false) => {
    if (course.turn) hear({ type: 'over', how: 'done' });
    clearTimeout(quietTimer);
    const mine: Turn = {
      began: Date.now(), open: 0, stopping: false, answers: [], error: null, granted: [],
      plan: folding || orderIn(message.text)?.key === 'handOver' ? null : { itemId: '', text: '' },
    };
    turn = mine;
    hear({ type: 'begin', folding, ...(!isNote && !folding && { person: message }) });
    try {
      // Words that come with a refusal go this way alone.
      insistOnWords(message);
      const now = await ready();
      if (turn !== mine) return;
      await apply();
      if (turn !== mine) return;
      mine.before = usedNow();
      const blocks = blocksOf(message, abilities.images, profile.namesFiles);
      // An order is one only at the head of what it is sent.
      mine.waits = preface !== null && ((folding && profile.foldsSilently === true) || (profile.oneText === true && /^\s*\/[^\s/]+(?:\s|$)/.test(message.text)));
      if (mine.waits) keepWaiting();
      // Marked as the model's alone: OpenCode names a chat after all else in its first prompt, and finds a command only where that begins with one.
      else if (preface !== null) blocks.unshift({ type: 'text', text: preface, annotations: { audience: ['assistant'] } });
      mine.isBehind = isAtWork();
      prompt(mine, now, blocks);
    } catch (error) {
      if (turn !== mine) return;
      const { code, message: text } = meaningOf(error, profile);
      finish('failed', { code, text });
    }
  };

  const alive = () => {
    if (closing) throw trouble('agent-gone', `${profile.label} is closed`);
  };

  try {
    await begin(start.resume);
  } catch (error) {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    throw error;
  }

  const send = async (message: Outgoing) => {
    alive();
    insistOnWords(message);
    // Before a turn begins: where it stays at another model the message is not the agent's, and waits with whoever sent it.
    if (!isService && !turn && !course.turn && !needsNew && hasOtherModel()) await apply().catch((error) => { throw meaningOf(error, profile); });
    if (turn || course.turn) {
      queue.push({ message });
      watch();
    } else await beginTurn({ message });
  };

  return {
    send,
    async stop() {
      alive();
      queue = [];
      if (!turn && !course.turn) return;
      if (turn?.stopping) return;
      if (turn) turn.stopping = true;
      asking.withdraw();
      void hands.endAll();
      // Its session is closed then, and a setting that waited for an answer goes with its process.
      needsNew ||= isService;
      if (turn && !turn.open) return finish('stopped');
      live?.wire.notify('session/cancel', { sessionId });
      if (live) void letGo(live.wire);
      if (!turn) return endWoken('stopped');
      clearTimeout(turn.timer);
      turn.timer = setTimeout(() => void live?.wire.close(0), times.stopMs);
    },
    async answer(askId, answer) {
      if (turn?.planAsk === askId) answerPlan(turn, answer);
      else asking.answer(askId, answer);
    },
    async change(part) {
      alive();
      const before = options;
      const wanted = { ...options, ...part };
      // Not by what it was: while the agent plans, it stands behind its fence too.
      if (part.permission !== undefined && (part.permission === 'fenced') !== isFenced) throw trouble('no-permission', 'A fence stands around a process from its beginning to its end.');
      const isLate = profile.onlyAtStart?.some((name) => wanted[name] !== before[name]) ?? false;
      if (isService) insistOn(wanted.permission, sessionId);
      if (!isLate) modeFor(wanted.permission, live?.settings.mode, withModes(), first.mode?.now);
      else if (!abilities.permissions.includes(wanted.permission)) throw trouble('no-permission', `${profile.label} has nothing for the chosen permission.`);
      options = wanted;
      if (options.permission !== 'plan') beforePlan = options.permission;
      needsNew ||= isLate;
      // An agent that says "done" to a change in the middle of a turn goes on as before: it holds from the next one.
      if (turn || course.turn || isService) return;
      try {
        await ready();
        await apply();
      } catch (error) {
        options = before;
        needsNew ||= isLate;
        throw meaningOf(error, profile);
      }
    },
    async takeBack(messageId) {
      const count = queue.length;
      queue = queue.filter(({ message }) => message.id !== messageId);
      return queue.length < count;
    },
    async forget(choiceId) { asking.forget(choiceId); },
    async stopBackground(backgroundId) {
      const pids = watched.get(backgroundId);
      if (!pids) throw trouble('background-gone', `Nothing that can be stopped runs as ${backgroundId}`);
      for (const pid of pids.flatMap((one) => [...processesBelow(one), one])) signal(pid, 'SIGTERM');
    },
    printed(backgroundId) {
      const isOurs = hands.pidOf(backgroundId) !== undefined;
      return printedOf({ pid: watched.get(backgroundId)?.[0], ...(isOurs ? { text: hands.textOf(backgroundId) } : { file: profile.printsTo?.(backgroundId, livesIn) }) });
    },
    ...(abilities.steer && {
      async steer(message: Outgoing) {
        alive();
        const mine = turn;
        if (!mine?.open || mine.stopping || !live) return send(message);
        // The agent takes what comes behind the word for the will of the person, and only words.
        const word = profile.steerWord ?? '';
        if (word && (message.from === 'app' || message.files.length)) return send(message);
        insistOnWords(message);
        const blocks = blocksOf({ ...message, text: word + message.text }, abilities.images, profile.namesFiles);
        if (profile.steer === 'prompt') {
          hear({ type: 'person', message });
          return prompt(mine, live, blocks, word !== '');
        }
        const answer = fieldsOf(await live.wire.request('_session/steering', { sessionId, prompt: blocks }, 60_000));
        // The turn ended meanwhile, or nobody knows any more whether it has.
        if (answer.outcome !== 'injected') return send(message);
        if (turn === mine) hear({ type: 'person', message });
      },
    }),
    ...(abilities.fold && {
      async fold() {
        alive();
        if (turn || course.turn) throw trouble('busy', 'The context is compacted between two turns');
        await beginTurn({ message: { id: newId(), text: profile.fold!, files: [] } }, true);
      },
    }),
    close() {
      if (closing) return closing;
      const isBusy = Boolean(turn ?? course.turn);
      clearTimeout(turn?.timer);
      asking.withdraw();
      if (isBusy) live?.wire.notify('session/cancel', { sessionId });
      for (const item of course.background) hear({ type: 'ended', backgroundId: item.id });
      if (turn?.planAsk) tell({ type: 'ask-over', askId: turn.planAsk, answer: null });
      hear({ type: 'over', how: 'stopped' });
      turn = null;
      queue = [];
      closing = Promise.resolve();
      clearTimeout(quietTimer);
      clearInterval(watchTimer);
      clearTimeout(askTimer);
      closing = Promise.resolve(coming).catch(() => {}).then(() => leave(times.leaveMs)).finally(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });
      return closing;
    },
  };
}
