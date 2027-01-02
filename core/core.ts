import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import type { Adapter } from '../adapters/contract.ts';
import { keepLibrariesIn } from '../adapters/library.ts';
import type { AgentOptions } from '../protocol/commands.ts';
import type { AgentEvent } from '../protocol/events.ts';
import type { Goal, Level } from '../protocol/goals.ts';
import { newId } from '../protocol/ids.ts';
import { machineOf } from '../protocol/machines.ts';
import { saidOfHub } from '../protocol/pulls.ts';
import { agentsIn } from '../protocol/services.ts';
import type { Action, ProjectLine } from '../protocol/wire.ts';
import { ownAgentsOf } from './agent-files/own-agents.ts';
import { lookAt } from './agent-files/places.ts';
import { startsWith } from './agent-tools/start.ts';
import { commandsIn } from './agent-tools/commands.ts';
import { tokensOn } from './agent-tools/tokens.ts';
import { deskOf, type Answer, type Tool } from './agent-tools/tools.ts';
import { createPrograms } from './api/programs.ts';
import { folderOfCopies } from './api/repositories.ts';
import { mayStayAwake } from './awake.ts';
import { besideChats } from './beside.ts';
import { insistOnTurn, actOn, goalIn, type GoalAction } from './chats/act.ts';
import { answeredOn } from './chats/answered.ts';
import { callsOn, endCalls, presetsNamedOn } from './chats/named-presets.ts';
import { skillsNamedOn } from './chats/named-skills.ts';
import { askOnceOn } from './chats/ask-once.ts';
import { changeOptions } from './chats/change.ts';
import { createChats, type ChatsPorts } from './chats/chats.ts';
import type { Hearing } from './chats/runner-door.ts';
import { systemClock, type Clock } from './chats/clock.ts';
import { earlyFoldOn, foldsOnly } from './chats/early-fold.ts';
import { newestOf, newFoldersOn } from './chats/new-folder.ts';
import { deletingOn } from './chats/delete.ts';
import { filesIn } from './chats/files.ts';
import { onlyReading, putsBesideAway, standsBeside } from './chats/beside.ts';
import { tidyOn } from './chats/tidy.ts';
import { createOutside } from './chats/outside.ts';
import { namesOn } from './chats/names.ts';
import { picturesOn } from './chats/pictures.ts';
import { refuse } from './chats/refuse.ts';
import { lookedAtAnew, type StartPorts } from './chats/start.ts';
import { issuesOn } from './chats/issues.ts';
import { turnFilesOn } from './chats/turn-files.ts';
import { renewSearch } from './find.ts';
import { realOf, groundsOfOwner, insist, type Grounds } from './files/grounds.ts';
import { pointAt } from './files/find.ts';
import { createPlaces, within } from './files/places.ts';
import { createCredits, isAboutCredits } from './credits/credits.ts';
import { payerOf } from '../protocol/accounts.ts';
import { accountsOn } from './accounts.ts';
import { closedIn } from './closed.ts';
import { furtherOf } from './chats/move.ts';
import { fenceOf } from './fence.ts';
import { creditRoutes } from './credits/routes.ts';
import { createFar } from './hands/far.ts';
import { gateOn } from './hands/gate.ts';
import { handsLeave } from './hands/leave.ts';
import { handsRows } from './hands/rows.ts';
import { remoteTools } from './hands/tools.ts';
import { createCrew, namedOf, type Crew } from './crew/crew.ts';
import { helperRoutes } from './crew/routes.ts';
import { accountEnvNow, withoutAccounts } from './git/account.ts';
import { identityRoutes } from './git/identity.ts';
import { listBranches } from './git/branches.ts';
import { requestOf } from './git/requests.ts';
import { makeWorktree, worktrees } from './git/worktree.ts';
import { cutsOn } from './cut.ts';
import { isAboutHelpers } from './crew/asking.ts';
import { isAboutBefore } from './goals/before.ts';
import { createGoals } from './goals/goals.ts';
import { stuckOf } from './goals/land.ts';
import { leftOn } from './goals/left.ts';
import { landingWords, someOf } from './goals/landing-words.ts';
import { type LandingPorts, landingsOn } from './goals/landings.ts';
import { reopen } from './goals/reopen.ts';
import { homeOn } from './goals/home.ts';
import { morningOn } from './goals/morning.ts';
import { awayOn } from './away.ts';
import type { GitWays } from './git/routes.ts';
import { topOf } from './goals/tree.ts';
import { createLetters, isAboutLetter } from './letters/letters.ts';
import { letterRoutes } from './letters/routes.ts';
import { letterTools } from './letters/tools.ts';
import { holdHome } from './hold.ts';
import { folderOf } from './live/from-store.ts';
import { onceOn } from './once.ts';
import { environmentsOn } from './environment.ts';
import { treeRoutes } from './tree-routes.ts';
import { folderForTrees, portFor, treesOn } from './trees.ts';
import { createPulls } from './pulls/pulls.ts';
import { pullPlace } from './pulls/read.ts';
import { pullRoutes } from './pulls/routes.ts';
import { newestCode } from './rounds/folder.ts';
import { createRounds, type RoundsPorts } from './rounds/rounds.ts';
import { roundRoutes } from './rounds/routes.ts';
import { roundTools } from './rounds/tools.ts';
import { createServices } from './services.ts';
import { asidesOn } from './asides.ts';
import { judgeOn } from './permissions/judge.ts';
import { outsideWordsOn } from './outside-words.ts';
import { seldom } from './seldom.ts';
import { rulesOn } from './rules.ts';
import { settingsOn } from './settings.ts';
import { isUnwritten, retryOn } from './retry.ts';
import { roomOn } from './room.ts';
import { fillShelf, shelfOf } from './skills/shelf.ts';
import { agentShellsOn } from './shells/for-agents.ts';
import { commandsIn as savedCommands } from './shells/around.ts';
import { devServersOn, launchesIn } from './shells/dev-servers.ts';
import { isAboutRun, leaveOn } from './shells/leave.ts';
import { shellTools } from './shells/tools.ts';
import { sleepWatch } from './slept.ts';
import { statsRoutes } from './stats/routes.ts';
import { createStats } from './stats/stats.ts';
import { leftFolder, type Chat } from './store/chats.ts';
import { openStore } from './store/open.ts';
import { createSurfaces } from './surfaces/surfaces.ts';
import { createShows } from './screen/shows.ts';
import { screenOn } from './screen/tools.ts';
import { sharedOn } from './terminals/shared.ts';
import { terminalsOn } from './terminals/terminals.ts';
import { trustOn } from './trust.ts';
import { languageIn, wordsIn, type Say } from './words/words.ts';

export interface CoreOptions extends Pick<ChatsPorts, 'timing'> {
  /** For a person, and not for a test: only then its runners may keep the computer awake. */
  isReal?: boolean;
  /** The data folder. Only one core works with it at a time: another one throws (`hold.ts`). */
  home: string;
  /** The person's shell environment, as it is when an agent is started. */
  environment(): NodeJS.ProcessEnv;
  /** An installer may have told the shell of a new place since we began. */
  newPlaces?(): Promise<void>;
  /** Where the core listens, up to and with `/mcp`, where agents in terminals reach the tools: loopback. */
  address: string;
  /** Those whose own programs are looked at for chats that were begun there. */
  outsideOf?: Adapter[];
  /** The folders it may open; left out, those of an owner. */
  grounds?: Grounds;
  /** Of an invited person: what their keys begin with (`auth/devices.ts`). */
  mark?: string;
  /** Of an invited person, null for the owner. `of`: whose computer it is. `asks`: agents work only in modes that ask before every command. */
  guest?: { of: string; terminal: boolean; asks: boolean } | null;
  /** The name of whoever sits here, for the word of welcome. */
  person?: string;
  /** Done once the data folder is this core's own, and before anything in it is opened. */
  held?(): void;
  clock?: Clock;
  /** For tests. */
  rounds?: Pick<RoundsPorts, 'github' | 'isOnline' | 'isTight'>;
  /** For tests: how long nothing may move before the end of a run or of a goal's agent is believed. */
  moment?: number;
}

export type Core = ReturnType<typeof createCore>;

/** Everything but the network. It takes up what the last core has left at once; what is done meanwhile is written down and waits for that. */
export function createCore({ home, address, grounds = groundsOfOwner(home), guest = null, person, mark, held, outsideOf = [], clock = systemClock, timing, rounds: roundPorts, moment, isReal = false, ...options }: CoreOptions) {
  const letGo = holdHome(home, new URL(address).origin, 3_000);
  try {
    held?.();
  } catch (error) {
    letGo();
    throw error;
  }
  keepLibrariesIn(path.join(home, 'libraries'));
  const store = openStore(path.join(home, 'cindertrack.db'));
  const settings = settingsOn(store.settings);
  const shelf = shelfOf(home);
  fillShelf(shelf);
  const files = filesIn(path.join(home, 'files'));
  const tokens = tokensOn(store.settings);
  const { now } = clock;
  const sleep = sleepWatch(now, (from, to) => {
    try {
      store.slept(from, to);
      goals.slept(to);
    } catch (error) {
      console.error('That the computer slept could not be noted, so it counts as work:', error);
    }
  });
  const retry = retryOn({ clock, isOver: () => closing !== null });
  if (guest) withoutAccounts();
  const accounts = accountsOn({
    store, home, news: (...topics) => services.news(...topics),
    endRunner: (chatId) => chats.alone(chatId, (end) => end()),
    signOutOf: (agent, account) => services.agents.leaveAccount(agent, account),
    lookAgain: (agent) => void services.agents.lookAgain(agent),
  });
  const environments = environmentsOn(store, options.environment, (folder) => portFor(store.settings, folder), accountEnvNow, accounts.environmentOf);
  const trees = treesOn(store, home);
  const environment = environments.of;
  const services = createServices({ store, settings, shelf, home, grounds, guest: guest && { of: guest.of, terminal: guest.terminal }, person, onlyAsk: guest?.asks, now, environment, accounts, newPlaces: options.newPlaces, letsLoad: (projectId, agent) => trust.letsLoad(projectId, agent), readSoFar: () => outsideWords.soFar() });
  const far = createFar({ store, home, news: services.news });
  const closed = closedIn(home, guest !== null);
  const fence: NonNullable<StartPorts['fence']> = (at) => fenceOf({ ...at, home: homedir(), closed, dataFolder: realpathSync(home), starts: (folder) => trust.startsIn(at.projectId, folder) });
  const judge = judgeOn({ store, home: homedir(), closed, forGoal: (chatId, act) => goals.beginning.allows(chatId, act) });
  const trust = trustOn({ store, grounds, environment, ownPlaces: services.agents.ownPlaces, isMissing: services.agents.isMissing, news: services.news, isOverruled: judge.overrules });
  // A project may have come, or its folder may be back.
  services.onNews((topics) => void (topics.includes('projects') && trust.tellGit()));
  /** Of the agents that were asked for so far, for whoever cannot wait: one whose chat works on a goal is among them. */
  const knownAbilities = new Map<string, Adapter['abilities']>();
  const abilitiesOf = async (adapter: string) => {
    const { abilities } = await services.agents.adapterFor(adapter);
    knownAbilities.set(adapter, abilities);
    return abilities;
  };
  const labelOf = async (adapter: string) => (await services.agents.adapterFor(adapter)).label;
  const language = () => languageIn((name) => store.settings.get('all', name));

  function mayGoOn(chatId: string): void {
    if (chats.queue.isHeldByPerson(chatId)) refuse('held', 'In the chat of this goal messages wait that you stopped. Send them on or take them back there first.');
  }
  const fenceOfChat = (chatId: string, folder: string) => {
    const chat = store.chats.get(chatId)!;
    if (chat.options.permission !== 'fenced') return undefined;
    const whole = fence({ projectId: chat.projectId, folder, moreFolders: [chat.folder, files.folderOf(chatId), ...furtherOf(store, chatId)] });
    return standsBeside(store, chatId) ? onlyReading(whole, realOf(files.folderOf(chatId))) : whole;
  };
  const goals = createGoals({
    store, settings, environment, fence: fenceOfChat, holdsIn: path.join(home, 'holds'), language, now,
    nameOf: labelOf,
    turns: store.turns,
    scale: (adapter, at) => stats.scale(adapter, at),
    change: (chatId, part) => changeOptions(store, chatId, part, knownAbilities.get(store.chats.get(chatId)!.adapter) ?? null, now()),
    at: clock.at,
    noteSleep: sleep.look,
    ruleOn: judge.ruleOn,
    presets: () => services.agents.presets(),
    send: (chatId, text, isTheirs = false) => chats.queue.follow(chatId, { id: newId(), text, files: [], ...(!isTheirs && { from: 'app' }) }),
    mayGoOn,
    onReady: (goalId) => void landings.consider(goalId),
    say: (chatId, level, text, itemId) => chats.say(chatId, level, () => text, itemId === undefined ? {} : { itemId }),
    pause: (chatId) => chats.queue.pause(chatId),
  });
  const surfaces = createSurfaces({
    store, files, goals, environment, language, now, mayOpen: grounds.has, agreed: trust.agreed, ruleOn: judge.ruleOn,
    chats: {
      canSteer: async (chatId) => (await abilitiesOf(store.chats.get(chatId)!.adapter)).steer,
      steer: (chatId, message) => chats.queue.follow(chatId, message, true),
      send: (chatId, message) => chats.queue.follow(chatId, message),
      async beginGoal({ projectId, chatId }, wish) {
        // With the agent and the options of the chat the surface belongs to; of one that belongs to none, of the project's last chat.
        const like = store.chats.lines().find((line) => (chatId ? line.id === chatId : line.projectId === projectId)) ?? refuse('no-chat', 'There is no chat in this project yet whose agent could do this. Begin one first.');
        await beginGoal(projectId, like, wish);
      },
    },
  });
  services.onNews((topics) => { if (topics.includes('rules')) surfaces.heedRules(); });
  const shows = createShows({ now });
  const beside = besideChats({ showTo: (...given) => screen.showTo(...given), store, settings, files, home, grounds, isGuest: guest !== null, port: Number(new URL(address).port) });
  const pictures = picturesOn({ store, files, home, grounds, accountPlace: accounts.placeOf });
  const turnFiles = turnFilesOn({ store, now });
  const issues = issuesOn({ store, now });
  const outside = createOutside({ store, adapters: outsideOf, environment: environment(), isForgotten: store.deleted.isForgotten, brought: (chatId) => stats.count(chatId), named: (...told) => names.told(...told), files, language, now });
  // A chat that is written in is news every few seconds, and each time every page asks for the whole list.
  const outsideNews = seldom(() => services.news('outside'), 10_000);
  outside.onChange((isByHand) => (isByHand ? services.news('outside') : outsideNews.tell()));
  const room = roomOn({ store, home, now, news: services.news });
  const outsideWords = outsideWordsOn({ store, isTight: room.isTight, adapters: outsideOf, environment: environment(), now, zone: () => stats.zone(), onChange: outside.onChange });
  const stats = createStats({ store, now, older: () => outsideWords.soFar(true) });
  const names = namesOn({ store, agents: services.agents, environment, accountFor: accounts.forNew });
  /** Where goals and helpers are both off, an agent is to have nothing of ours that it was not given by a switch. */
  const mayPropose = ({ id, projectId, parentChatId }: Chat) => {
    const { goals, delegation } = settings.ofChat(id, projectId);
    return parentChatId === null && (goals || delegation.how !== 'off');
  };
  const letters = createLetters({
    store, now, language, abilitiesOf, bring, valueOf: services.valueOf,
    queue: { follow: (...given) => chats.queue.follow(...given), isHeldByPerson: (chatId) => chats.queue.isHeldByPerson(chatId) },
    say: (...given) => chats.say(...given),
    act: (action) => press(action, ''),
  });
  const toOthers = letterTools(letters);
  const leave = leaveOn({ store, now, kept: trust.forAgent, ruleOn: judge.ruleOn });
  const devServers = devServersOn({
    store, agreed: trust.agreed, mayRun: guest?.terminal !== false,
    folderOf(projectId, chatId) {
      const folder = folderOf(store)(projectId, chatId === null ? {} : { chatId });
      return folder !== null && grounds.has(folder) ? folder : null;
    },
  });
  const agentShells = agentShellsOn({
    showTo: (...given) => screen.showTo(...given),
    store, leave, servers: devServers, environmentOf: environments.ofProject, mayReadAll: () => store.settings.get('all', 'agents-read-shells') === true,
    commandsFor: async (chat) => savedCommands(realpathSync(chat.folder), home, trust.agreed(chat.projectId)),
  });
  const inShells = shellTools(agentShells);
  /** By the rules of the pages themselves (`files/rooms.ts`). */
  async function hasFile({ projectId, folder }: Pick<Chat, 'projectId' | 'folder'>, name: string): Promise<boolean> {
    const readable = () => [...grounds.temporary, ...store.projects.list().map((project) => project.path).filter(grounds.has)];
    const isOpen = (chatFolder: string) => store.chats.get(store.chats.cutFor(chatFolder)?.chatId ?? path.basename(chatFolder))?.projectId === projectId;
    const places = createPlaces({ closed: home, readable, isOpen });
    return pointAt(places, realpathSync(folder), name).then(({ kind }) => kind !== 'other', () => false);
  }
  const screen = screenOn({ store, shows, arranges: ({ projectId }) => services.valueOf(projectId, 'agentsScreen'), hasTerminal: agentShells.has, hasFile });
  /** Whoever was let in without a terminal gets none by way of an agent. */
  const shellsFor = ({ projectId, parentChatId }: Chat): Tool[] => {
    if (parentChatId !== null || guest?.terminal === false) return [];
    if (services.valueOf(projectId, 'agentsShells')) return inShells.run;
    return services.valueOf(projectId, 'agentsReadShells') ? inShells.read : [];
  };
  const rowsThere = handsRows((chatId) => far.folderOf(store.chats.get(chatId)!.projectId));
  const remote = remoteTools({
    far, may: handsLeave({ store, leave, ruleOnFile: judge.ruleOnFile }), folderOf: files.folderOf,
    did(chatId, name, input, done) {
      rowsThere.did(chatId, name, input, done);
      if (done.act.kind === 'change' || done.output) far.changed(store.chats.get(chatId)!.projectId);
    },
    patienceOf: async ({ adapter }) => (await services.agents.adapterFor(adapter)).longestCall ?? null,
  });
  /** All the others work on this computer or read what stands on it, and what is read could go over there. */
  const moreTools = (chat: Chat): Tool[] => machineOf(chat.projectId) !== null ? remote.tools : [...beside.tools(chat), ...toOthers(chat), ...shellsFor(chat), ...screen.tools(chat), ...(mayPropose(chat) ? roundTools(rounds) : [])];
  const helpers = { start: (...given: Parameters<Crew['start']>) => crew.start(...given), wait: (...given: Parameters<Crew['wait']>) => crew.wait(...given), look: (...given: Parameters<Crew['look']>) => crew.look(...given), atWork: (chatId: string) => crew.atWork(chatId) };
  // Only what the settings of its project let help.
  const presets = ({ id, adapter, projectId }: Chat) => {
    const { how, providers } = settings.helpersOf(id, projectId);
    const mayHelp = (wanted: string) => how === 'any' || (how === 'chosen' ? providers.some((its) => its.adapter === wanted) : wanted === adapter);
    return services.agents.presets().filter((one) => agentsIn(one).every((its) => mayHelp(its.adapter))).map(namedOf);
  };
  const desk = deskOf({ store, settings, goals, helpers, surfaces, moreTools, presets, pictures });
  const roleOf: StartPorts['roleOf'] = ({ adapter, projectId }, name) => {
    const projectFolder = (id: string) => store.projects.list().find((project) => project.id === id)?.path ?? null;
    const its = environment({ agent: adapter, project: projectId });
    const world = { home: its.HOME ?? homedir(), environment: its, data: home, projectFolder, projects: () => store.projects.list().map(({ id }) => id), ownPlaces: () => services.agents.ownPlaces() };
    const own = ownAgentsOf(lookAt(world, projectId), adapter).find((one) => one.name === name);
    // Of one that the program brings along only the name is known: it has the words itself.
    return own ?? (services.agents.bringsOf(adapter).some((one) => one.name === name) ? { name, words: '', model: null } : undefined);
  };
  const starts = { machineName: far.nameOf, store, files, grounds, environment, closed, accountPlace: accounts.placeOf, roleOf, ownAgent: services.agents.ownOf, ownCard: services.agents.cardOf, argsOf: environments.argsOf, agreed: trust.forAgent, startsWith: startsWith({ store, settings, desk, shelf, far, wantsLook: (folder) => launchesIn(folder).looks }), commands: commandsIn(home), fence };
  const callTool: ChatsPorts['callTool'] = async (chatId, name, input, gone, isAgain) => {
    if (shared.isFor(name)) return shared.call(chatId, name, input, gone, isAgain);
    const answer = await desk.call(chatId, name, input, gone, isAgain);
    if (!answer && isAgain) return null;
    if (!answer) return { ok: false, text: `This chat has no tool "${name}" any more. Go on without it.` };
    const { picture, ...said } = answer;
    return { ...said, ...(picture && { picture: { mime: picture.mime, data: picture.data.toString('base64') } }) };
  };
  function heard(chatId: string, event: AgentEvent) {
    if (event.type === 'turn-over' && event.how !== 'done') remote.stop(chatId);
    if (event.type === 'turn-over') endCalls(store, chatId);
    if (event.type === 'turn-began' && store.settings.get(chatId, leftFolder)) store.settings.set(chatId, leftFolder, null);
    for (const one of [services, stats, credits, rounds, surfaces, names, letters, programs]) one.heard(chatId, event);
    if (foldsOnly(store, chatId, event)) return Promise.resolve();
    return retry(`What the agent of chat ${chatId} told could not be noted for its goal.`, () => goals.heard(chatId, event), (error) => { if (isUnwritten(error)) return true; throw error; }).then(() => {
      if (event.type === 'turn-over') void landings.turnOver(chatId);
    });
  }
  const credits = createCredits({ store, home, adapterOf: services.agents.adapterFor, environment, language, now, news: services.news, chats: () => chats });
  const shared = sharedOn({ store, abilitiesOf, labelOf, mayOpen: guest?.terminal !== false, isByKey: credits.payer.isOn, say: (...given) => chats.say(...given) });
  const [withAnswered, withPresets] = [answeredOn({ store, files }), presetsNamedOn({ store, files, presets: services.agents.presets })];
  const withSkills = skillsNamedOn({ store, files, shelf, presets: services.agents.presets });
  /** What has to be there before an agent begins: what was said before, and for a project on another computer what is known of it. */
  async function bringForRun(chatId: string): Promise<void> {
    const { projectId } = store.chats.get(chatId)!;
    if (machineOf(projectId) !== null) await far.prepare(projectId);
    await outside.bring(chatId);
  }
  const chats = createChats({
    ...starts, language, now, clock, abilitiesOf, timing, heard, callTool, pictures, judge, turnFiles, isOpenElsewhere: outside.isOpenElsewhere, bring: bringForRun, asItWas: rowsThere.asItWas, lookThere: outside.lookThere, ready: (chatId) => newFolders.ready(chatId), staysAwake: () => isReal && mayStayAwake(store.settings),
    runs: path.join(home, 'run'), credits: credits.payer, terminal: shared, calls: callsOn({ store, presets: services.agents.presets }), fill: (chatId, message) => withSkills(chatId, withPresets(chatId, withAnswered(chatId, message))), onGiven: (...given) => goals.written(...given),
    // A goal whose words nobody got is none.
    onTakenBack: (messageId) => { if (store.goals.get(messageId)?.endedAt === null) goals.drop(messageId); },
  });
  /** For whoever is about to read the rows of a chat. What keeps them away is said in the chat, once, and tried again the next time. */
  async function bring(chatId: string): Promise<void> {
    try {
      await outside.bring(chatId);
      await outside.lookThere(chatId).catch((error) => console.error(`Whether chat ${chatId} went on elsewhere could not be seen:`, error));
    } catch (error) {
      const { code, message } = error as Error & { code?: string };
      if (closing || store.outside.waitsFor(chatId) === null || store.chats.get(chatId)!.seq > 0) return;
      chats.say(chatId, code === 'cannot' ? 'info' : 'warning', (say, said) => (code === 'cannot' ? say('chat.pastUnseen') : code === 'gone' ? say('chat.pastGone') : say('chat.pastLater', { why: said(message) })));
    }
  }
  const newFolders = newFoldersOn({ store, home, environment, valueOf: services.valueOf, agreed: trust.agreed, language, now, say: (...given) => chats.say(...given) });
  const terminals = terminalsOn({ ...starts, doorOf: (chatId) => ({ address, token: tokens.give(chatId) }), now, adapterOf: services.agents.adapterFor, heard, say: chats.say });

  const morning = morningOn({ store, clock, language: () => wordsIn(language()) });
  const away = awayOn({ store, now, news: services.news });
  /** For a round that begins without the folder of the one before. */
  const makeFolder: LandingPorts['makeFolder'] = (projectId, title, base) => cutWorktree(store.projects.list().find(({ id }) => id === projectId)!, title, base);
  const landings = landingsOn({
    store, settings, goals, environment, fence: fenceOfChat, language, clock, retry, onAlone: morning.landed,
    without: chats.without,
    isBusy: chats.isBusy,
    isKept: trees.isOfPerson,
    makeFolder,
    say: (chatId, level, text, itemId) => chats.say(chatId, level, () => text, itemId === undefined ? {} : { itemId }),
    nameOf: labelOf,
    async canCommit(chatId) {
      const { adapter, options } = store.chats.get(chatId)!;
      return options.permission !== 'read' && options.permission !== 'plan' && !terminals.holds(chatId) && (await abilitiesOf(adapter)).seen !== 'terminal';
    },
    send(chatId, text) {
      const id = newId();
      chats.queue.follow(chatId, { id, text, files: [], from: 'app' });
      return id;
    },
    // Read already, or gone for good: then there is nothing to take back.
    unsend: (chatId, messageId) => void chats.queue.takeBack(chatId, messageId).catch(() => {}),
  });

  const homeward = homeOn({ store, settings, goals, landings, language, now, isBusy: chats.isBusy });
  const left = leftOn({ store, goals, clock, moment, isHeld: terminals.holds });
  const earlyFold = earlyFoldOn({ store, clock, abilitiesOf, isPaidByKey: credits.payer.isOn, isBusy: chats.isBusy });
  const besideAway = putsBesideAway({ store, chats, now });
  const tidy = tidyOn({ store, clock, news: services.news, isBusy: chats.isBusy, requestOf });
  services.onNews((topics) => { if (topics.includes('settings')) { earlyFold.look(); void tidy.look(); } });

  async function onGoal(action: GoalAction): Promise<void> {
    const { goalId } = action;
    switch (action.type) {
      case 'goal-answer':
        // The clock was faster than a phone without a line: the answer changes what was taken.
        if (goals.isDecided(goalId, action.questionId)) return goals.decideAnew(goalId, action.questionId, action.text);
        goals.stillAsks(goalId, action.questionId);
        return landings.answer(goalId, action.text) ? undefined : goals.answer(goalId, action.text);
      case 'goal-wait':
        return goals.wait(goalId, action.questionId);
      case 'goal-decide-anew':
        return goals.decideAnew(goalId, action.decidedId, action.text);
      case 'goal-send-back':
        goals.stillIn(goalId, action.round);
        return (await landings.workAgain(goalId, action.text)) ? undefined : goals.sendBack(goalId, action.text);
      case 'goal-drop':
        if (action.round !== undefined) goals.stillIn(goalId, action.round);
        return goals.drop(goalId);
      case 'goal-end': {
        goals.stillIn(goalId, action.round);
        const files = await goals.filesNow(goalId);
        goals.stillIn(goalId, action.round);
        // The agent may have been asked to commit for a landing.
        landings.notYet(goalId);
        return goals.endAsIs(goalId, files);
      }
      case 'goal-home':
        return homeward.bring(action);
      case 'goal-land':
        return landings.press(goalId, action);
      case 'goal-not-yet':
        return landings.notYet(goalId);
      case 'goal-take-back':
        return landings.takeBack(goalId, action.seen);
      case 'goal-seen':
        return landings.seen(goalId);
      case 'goal-check':
        goals.stillIn(goalId, action.round);
        return crew.check(goalId, action.kind);
    }
  }

  const cuts = cutsOn(store);
  /** `wanted` null: the commit the project is at. */
  async function cutWorktree(project: ProjectLine, title: string, wanted: string | null, its: Pick<Parameters<typeof makeWorktree>[0], 'isForeign' | 'upstream'> = {}) {
    // A worktree holds all of the repository, of which the project may be a part.
    insist(grounds, (await topOf(project.path)) ?? project.path);
    try {
      const below = await folderForTrees((await topOf(project.path)) ?? project.path, home, services.valueOf(project.id, 'treesIn'));
      if (below) insist(grounds, below);
      const { folder, branch, from, base, notCopied } = await makeWorktree({
        project: project.path, home, below, branches: services.valueOf(project.id, 'branchNames'), title, base: wanted, ...its,
        noted: (name, base, branch) => cuts.note({ name, project: project.path, base, branch }),
      });
      trees.note(folder, 'chat');
      // A project may be a part of its repository; the chat works in the same part.
      const part = path.relative((await topOf(project.path))!, realpathSync(project.path));
      return { folder: path.join(folder, part), branch, cutFrom: from, base, notCopied };
    } catch (error) {
      return refuse('cannot', landingWords(wordsIn(language())).stuck(stuckOf(error), ''));
    }
  }
  const rules = rulesOn({ store, judge, adapterOf: services.agents.adapterFor, environment, now, news: services.news });
  const notesOn = (notCopied: string[]) => (notCopied.length > 0 ? [(say: Say) => say('chat.notCopied', { files: someOf(say, notCopied) })] : []);
  async function worktreeFor(project: ProjectLine, title: string, ref?: string) {
    const pull = /^refs\/pull\/(\d+)\/head$/.exec(ref ?? '')?.[1];
    if (pull) {
      insist(grounds, (await topOf(project.path)) ?? project.path);
      const its = await pullPlace(project.path, Number(pull)).catch((error) => refuse('cannot', landingWords(wordsIn(language())).stuck(stuckOf(error), '')));
      if ('state' in its) return refuse('cannot', saidOfHub(its));
      // It goes back to GitHub, and not into a branch here.
      const { base, notCopied, ...place } = await cutWorktree(project, title, its.commit, { isForeign: true, upstream: its.upstream });
      return { ...place, cutFrom: null, notes: notesOn(notCopied) };
    }
    const chosen = ref === undefined ? null : ((await listBranches(project.path)).find((one) => one.ref === ref) ?? refuse('cannot', landingWords(wordsIn(language())).stuck({ kind: 'gone', what: 'branch', name: ref.replace(/^refs\/\w+\//, '') }, '')));
    // In a copy of ours nobody works: what counts there is what the server had when it was fetched.
    const isCopy = within(folderOfCopies(realpathSync(home)), project.path) !== null;
    const { commit, isLate } = await newestOf(project.path, chosen?.name ?? null);
    // One of a server's own was chosen by its full name: what was just fetched is behind that.
    const { base, notCopied, ...place } = await cutWorktree(project, title, chosen?.remote ? chosen.ref : !chosen && isCopy ? 'refs/remotes/origin/HEAD' : (commit ?? chosen?.commit ?? null));
    const notes = [
      ...(isLate ? [(say: Say) => say('chat.notFresh')] : []),
      ...notesOn(notCopied),
    ];
    // It goes back to where it came from, not to what the person has open.
    return { ...place, ...(chosen && { cutFrom: chosen.name }), notes };
  }
  /** A worktree of the project that is there, for one more chat to work in. */
  async function worktreeAt(project: ProjectLine, wanted: string) {
    const top = await topOf(project.path);
    const all = top ? await worktrees(top) : [];
    const tree = grounds.has(wanted) && existsSync(wanted) ? all.find(({ folder }) => folder === wanted) : undefined;
    if (!top || !tree) return refuse('cannot', landingWords(wordsIn(language())).stuck({ kind: 'gone', what: 'folder', name: wanted }, ''));
    const inside = path.join(tree.folder, path.relative(top, realpathSync(project.path)));
    if (trees.ofChats(tree.folder) === null) trees.note(tree.folder, 'person');
    const [main] = all;
    // Where others work already, it goes back to where theirs does.
    const other = store.chats.lines().find((chat) => chat.branch !== null && within(tree.folder, chat.folder) !== null);
    const from = main!.branch !== tree.branch && tree.branch !== null ? main!.branch : null;
    return { folder: existsSync(inside) ? inside : tree.folder, branch: tree.branch, cutFrom: (other ? other.cutFrom : from) ?? null };
  }
  const asides = asidesOn({ store, files, now, news: services.news });
  const deleting = deletingOn({ store, chats, home, worktreeOf: trees.ofChats, now, closeSurface: (surfaceId) => surfaces.act({ type: 'surface-close', surfaceId, closed: true }) });
  const askOnce = askOnceOn({ store, agents: services.agents, environment });
  const pulls = createPulls({ store, clock, language, queue: chats.queue, say: chats.say, abilitiesOf, askOnce });
  const answerOwn: NonNullable<Parameters<typeof actOn>[0]['answerOwn']> = (...given) => {
    const its = [{ is: isAboutCredits, answer: credits.answer }, { is: isAboutLetter, answer: letters.answer }, { is: isAboutRun, answer: leave.answer }, { is: isAboutBefore, answer: goals.beginning.answer }, { is: isAboutHelpers, answer: crew.answer }].find(({ is }) => is(given[1]));
    its?.answer(...given);
    return its !== undefined;
  };
  const act = actOn({
    store, settings, chats, files, home, grounds, now, abilitiesOf, labelOf, terminals, shared, onGoal, onWritten: goals.written, onGoals: ({ goals: all }) => landings.pressAll(all), onWorkflow: goals.follow, undoRule: rules.undo, answerOwn, onSurface: surfaces.act, settled: accounts.settled, makeFolder: worktreeFor, findFolder: worktreeAt, newFolders, turnFiles, takeOver: outside.takeOver, bring, remove: deleting.delete, news: services.news,
  });
  const rounds = createRounds({
    store, settings, goals, chats, clock, moment, environment, language, mayOpen: grounds.has, isTight: room.isTight, ...roundPorts,
    news: services.news,
    startFor: services.agents.startFor,
    payer: (adapter, projectId) => payerOf(adapter, accounts.forNew(adapter, projectId)),
    address: address.replace(/\/mcp$/, ''),
    async makeFolder(project, title) {
      const { base, trouble } = await newestCode(project.path);
      const { notCopied, ...place } = await cutWorktree(project, title, base);
      return { ...place, note: trouble };
    },
  });
  async function beginGoal(projectId: string, { adapter, options }: { adapter: string; options: AgentOptions }, wish: string, level?: Exclude<Level, 'own'>): Promise<Goal['id']> {
    const [chatId, id] = [newId(), newId()];
    await press({ type: 'chat-begin', chatId, projectId, adapter, options, message: { id, text: wish, files: [] }, ownFolder: false, level, goal: true }, '');
    return id;
  }
  /** A message that the person makes a goal. Sent twice, or from two pages, it is one: it has the id of its message. */
  async function openFor({ chatId, message }: Pick<Extract<Action, { type: 'send' }>, 'chatId' | 'message'>): Promise<void> {
    if (store.goals.get(message.id)) return;
    const other = store.goals.openOf([chatId]).find(({ leadChatId }) => leadChatId === chatId);
    if (other) refuse('cannot', `The goal "${other.title}" of this chat is not over. Land it or drop it first.`);
    await goals.open({ id: message.id, chatId, ...goalIn(message) }, () => {
      const { projectId, start, runOver } = store.chats.get(chatId)!;
      settings.askForTests(chatId, projectId);
      store.chats.change(chatId, { start: lookedAtAnew(start), runStale: !runOver });
    });
  }
  /** `cindertrack goal`: a goal in the project around this folder, with the agent a new chat there would begin with. */
  async function wish(folder: string, text: string, level?: Exclude<Level, 'own'>): Promise<{ goalId: string; title: string; project: string }> {
    const project = await services.projects.around(folder);
    const { id, start } = await services.agents.readyFor(project.id);
    const goalId = await beginGoal(project.id, { adapter: id, options: start }, text, level);
    return { goalId, title: store.goals.get(goalId)!.title, project: project.name };
  }

  /** A goal opened, with all that is known of its landing. Null: there is none. */
  async function opened(goalId: string): Promise<Goal | null> {
    if (!store.goals.get(goalId)) return null;
    // One look for both: what the button would do is for the files that stand there.
    const sight = await goals.see(goalId);
    return { ...(await goals.page(goalId, sight)), ...(await landings.of(goalId, sight)) };
  }

  const once = onceOn(store, now);
  /** What somebody may do hangs on the folder of its project, also when it was theirs before and is not any more. */
  function mayAct(action: Action): void {
    if (action.type === 'goals-land') return action.goals.forEach(({ goalId }) => mayAct({ type: 'goal-seen', goalId }));
    const { projectId, chatId, goalId, surfaceId } = action as { projectId?: string; chatId?: string; goalId?: string; surfaceId?: string };
    const its = projectId ?? (chatId && store.chats.get(chatId)?.projectId) ?? (goalId && store.goals.get(goalId)?.projectId) ?? (surfaceId && store.surfaces.lines([surfaceId])[0]?.projectId);
    const project = store.projects.list().find(({ id }) => id === its);
    if (project) insist(grounds, project.path);
  }
  const gate = gateOn({ projectOf: (chatId) => store.chats.get(chatId)?.projectId ?? null, nameOf: far.nameOf, abilitiesOf, labelOf });
  /** Every press of a person, and of a program with a key. `id`: what it was sent with; the same again does nothing more. */
  async function press(action: Action, by: string, { id, ready }: { id?: string; ready?: () => Promise<unknown> } = {}): Promise<void> {
    if (closing) refuse('closing', 'CinderTrack is closing. Nothing was changed.');
    mayAct(action);
    const work = async () => {
      insistOnTurn(store, action);
      await gate(action);
      const isGoal = (action.type === 'chat-begin' || action.type === 'send') && action.goal;
      const again = action.type === 'send' && action.again;
      await crew.around(action, () => act(action, by, again ? () => reopen({ store, goals, makeFolder }, action.chatId, action.message.id, again) : isGoal ? () => openFor(action) : ready));
      // With an id it is a person's: the chats of schedules and of programs with a key are no habit of theirs.
      if (id === undefined || (action.type !== 'chat-begin' && action.type !== 'change' && action.type !== 'change-agent')) return;
      const chat = store.chats.get(action.chatId)!;
      // Who works on a goal may be the word of its workflow, and is no habit either.
      services.agents[action.type === 'chat-begin' ? 'noteBegun' : 'noteChanged'](chat.projectId, chat.id, action.type === 'chat-begin' ? action : chat);
    };
    if (id !== undefined) { morning.isThere(); away.isThere(); }
    return id === undefined ? work() : once(id, action, work);
  }
  const programs = createPrograms({
    store, settings, clock, language, home, mark,
    projects: services.projects,
    agents: services.agents,
    act: (action, by) => press(action, by),
    // Sent twice, "land" is still one landing: what a goal that is done would yet do is the person's to press.
    callOff: landings.callOff,
    seenOf: async (goalId) => (store.goals.get(goalId)?.state === 'ready' && (await opened(goalId))?.lands?.seen) || '',
    say: (chatId, level, text) => chats.say(chatId, level, () => text),
    spentBy: (...given) => goals.spentBy(...given),
    async begin({ projectId, adapter, options, level, text, from, ...goal }) {
      settings.fix(goal.chatId, projectId, level ?? undefined);
      await press({ type: 'chat-begin', chatId: goal.chatId, projectId, adapter, options, message: { id: goal.id, text, files: [] }, ownFolder: true, from }, goal.byKey ?? '', { ready: () => goals.open(goal) });
    },
  });

  /** Stops what the agent of a chat is at, and ends it with all it has begun. The chat stays and goes on with the next message. */
  async function endAgent(chatId: string): Promise<void> {
    if (terminals.holds(chatId)) return void (await terminals.stop(chatId));
    await chats.queue.stop(chatId);
    await chats.alone(chatId, (endRunner) => endRunner());
  }

  let closing: Promise<void> | null = null;
  // First, so that no message slips to an agent whose folder is being landed.
  landings.resume();
  const cleared = Promise.all([deleting.clearFiles(), cuts.clearOld()]).catch((error) => console.error('What was left of deleted chats could not be cleared:', error));
  const recovered = credits.load().then(chats.recover).then((found) => {
    if (!closing) {
      credits.settle();
      leave.clear();
    }
    return found;
  });
  const crew = createCrew({
    store, settings, goals, chats, files, home, clock, language, abilitiesOf, settled: accounts.settled, recovered,
    agents: async (projectId, only) => (await services.agents.list(projectId, only)).agents,
    presets: services.agents.presets,
    mayHelp: programs.mayHelp,
    isForPerson: judge.isForPerson,
    onNews: services.onNews,
  });
  recovered.catch((error) => console.error('What the last core left could not be taken up:', error)).finally(() => closing ?? (void goals.begin().catch((error) => console.error('What the tests of goals hold could not be looked at:', error)), landings.begin(), surfaces.begin(), rounds.begin(), pulls.begin(), left.begin(), earlyFold.begin(), void tidy.look(), besideAway.look(), programs.start(), outsideWords.begin(), renewSearch(store, () => closing !== null).catch((error) => console.error('The search could not be renewed:', error))));

  return {
    store, settings, accounts, goals, files, far, rules, trust, asides, desk, askOnce, surfaces, shows, services, environments, rounds, stats, crew, terminals, shared, outside, bring, turnFiles, issues, names, programs, recovered,
    /** What the core itself says in a chat. */
    say: chats.say,
    /** What else the door has to answer. */
    agentShells,
    devServers,
    beside: { ...beside.door, routes: [...beside.door.routes, ...roundRoutes(rounds), ...tidy.routes, ...away.routes, ...statsRoutes(stats, store), ...creditRoutes(credits), ...helperRoutes({ store, crew }), ...letterRoutes(letters), ...room.routes], git: (ways: GitWays) => [...pullRoutes(pulls)(ways), ...treeRoutes({ trees, home, grounds, valueOf: services.valueOf })(ways), ...identityRoutes(ways)], toPerson: (way: Parameters<typeof rounds.toPerson>[0]) => { rounds.toPerson(way); pulls.toPerson(way); morning.toPerson(way.ring); } },
    /** Somebody looks at a page. */
    isThere: away.isThere,
    goal: opened,
    lately: landings.lately,
    home: homeward,
    isBrowserRunning: beside.isBrowserRunning,
    stuck: chats,
    printed: chats.printed,
    wish,
    /** What an agent in a terminal may do that comes with this token; null: nothing. */
    enter(token: string) {
      const chatId = tokens.chatOf(token);
      return chatId === null ? null : { offers: desk.tools(chatId), call: async (name: string, input: unknown, gone: AbortSignal) => (await callTool(chatId, name, input, gone, false))! };
    },
    act: (action: Action, by: string, id?: string) => press(action, by, { id }),
    endAgent,
    /** Ends whatever works in this project. */
    async leave(projectId: string): Promise<void> {
      surfaces.leaveProject(projectId);
      for (const { id } of store.chats.lines().filter((chat) => chat.projectId === projectId)) {
        try {
          await endAgent(id);
        } catch (error) {
          console.error(`Chat ${id} could not be stopped:`, error);
        }
      }
    },
    /** Leaves the runners alone: they go on, and the next core takes them up. */
    close(): Promise<void> {
      sleep.close();
      newFolders.close();
      outside.close();
      outsideNews.close();
      landings.close();
      morning.close();
      left.close();
      earlyFold.close();
      tidy.close();
      besideAway.close();
      programs.close();
      terminals.close();
      stats.close();
      room.close();
      letters.close();
      pulls.close();
      // Before the runners are let go: a call that waits for the person is taken up by the next core.
      goals.beginning.close();
      closing ??= Promise.allSettled([outsideWords.close(), names.close(), rounds.close(), crew.close(), chats.close(), goals.close(), surfaces.close(), shows.close(), services.close(), beside.end(), cleared]).then((ends) => {
        // One that did not end well does not keep the store open.
        for (const end of ends) if (end.status === 'rejected') console.error('A part of the core did not end as it should:', end.reason);
        store.close();
      }).finally(letGo);
      return closing;
    },
  };
}
