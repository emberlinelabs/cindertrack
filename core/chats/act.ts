import type { Abilities } from '../../adapters/contract.ts';
import type { AgentOptions, Outgoing } from '../../protocol/commands.ts';
import type { Answer } from '../../protocol/events.ts';
import { looseProject, newId } from '../../protocol/ids.ts';
import { forAgent } from '../../protocol/efforts.ts';
import { order } from '../../protocol/orders.ts';
import { wordsOf } from '../../protocol/reply.ts';
import type { Action, ProjectLine } from '../../protocol/wire.ts';
import type { StepAgent } from '../../protocol/workflows.ts';
import { plain } from '../plain.ts';
import { modeFor } from '../crew/choose.ts';
import { noWorkflow, type Settings } from '../settings.ts';
import { realOf, type Grounds } from '../files/grounds.ts';
import { askedBeside, cameFrom, furtherFolders, issueOf, muted, noSession, type Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { clearChat, isOfThisSession } from './afresh.ts';
import { changeOptions, sound } from './change.ts';
import { becomesOwn, besideMode, isFirstAsked } from './beside.ts';
import type { Chats } from './chats.ts';
import { takeDraft, type DraftPorts } from './drafts.ts';
import { keep } from './early-fold.ts';
import { checkId, furtherFolder, privateFolder, type Files } from './files.ts';
import { firstName } from './first-name.ts';
import { issueIn } from '../git/requests.ts';
import { removeWorktree } from '../git/worktree.ts';
import { tie, tieByWords } from './issues.ts';
import { movedFrom, movingOn } from './move.ts';
import { noteName } from './names.ts';
import { folderIsNew, type newFoldersOn } from './new-folder.ts';
import { branchPlace, forgetOthers, isOfItsTime, putInPlace, toldOf } from './other-agent.ts';
import { refuse } from './refuse.ts';
import { someOf } from '../goals/landing-words.ts';
import { hasBegun } from '../goals/reopen.ts';
import { lookedAtAnew, sessionOf } from './start.ts';
import type { TurnFiles } from './turn-files.ts';
import { wayAgainOn } from './way-again.ts';
import { languageIn, wordsIn } from '../words/words.ts';

type Of<Type extends Action['type']> = Extract<Action, { type: Type }>;
export type GoalAction = Extract<Action, { type: `goal-${string}` }>;
export type SurfaceAction = Extract<Action, { type: `surface-${string}` }>;

/** What takes the place of the queue and the runner for an agent that has only a screen. */
export interface Terminals {
  /** This chat has one, or had. */
  holds(chatId: string): boolean;
  begin(chatId: string, message: Outgoing): Promise<void>;
  send(chatId: string, message: Outgoing): Promise<void>;
  stop(chatId: string): Promise<void>;
}
/** The agent's own program beside a chat (`terminals/shared.ts`). */
export interface BesideChats {
  /** Refuses where that cannot be. */
  open(chatId: string): Promise<void>;
  close(chatId: string): void;
}

/** The goal a message asks for. */
export function goalIn({ text, files }: Pick<Outgoing, 'text' | 'files'>): { title: string; wish: string } {
  const wish = wordsOf(text).trim() || files.map(({ name }) => name).join(', ');
  return { title: plain(wish, 80), wish };
}

export interface ActPorts {
  store: Store;
  settings: Settings;
  chats: Chats;
  files: Files;
  /** Our own data folder, and the folders this core may open. */
  home: string;
  grounds: Grounds;
  now(): number;
  abilitiesOf(adapter: string): Promise<Abilities>;
  /** The options of a chat that begins, with the account it takes where there are several (`accounts.ts`). */
  settled?(adapter: string, projectId: string, options: AgentOptions): AgentOptions;
  labelOf(adapter: string): Promise<string>;
  terminals: Terminals;
  shared: BesideChats;
  onGoal(action: GoalAction, by: string): Promise<void>;
  /** The person wrote in the chat itself. Called within the transaction that takes the message. */
  onWritten(chatId: string): void;
  /** Several goals at once. */
  onGoals(action: Extract<Action, { type: 'goals-land' }>): Promise<void>;
  onWorkflow(chatId: string, to: Of<'workflow'>['workflow']): Promise<void>;
  /** Takes back what an answer allowed from then on. */
  undoRule(chatId: string, askId: string): Promise<void>;
  /** True: the question was one of the core itself, and is answered. */
  answerOwn?(chatId: string, askId: string, answer: Answer, by: string): boolean;
  onSurface?(action: SurfaceAction, by: string): Promise<void>;
  /** A folder of its own for a new chat, with its branch, and the branch that was cut from: `from`, by its full name, or what the project is at. Refuses where that cannot be. */
  makeFolder(project: ProjectLine, title: string, from?: string): Promise<{ folder: string; branch: string; cutFrom: string | null; /** What the person should know of it. */ notes?: Parameters<Chats['say']>[2][] }>;
  /** The same of a worktree that is there. */
  findFolder(project: ProjectLine, folder: string): Promise<{ folder: string; branch: string | null; cutFrom: string | null }>;
  /** Folders that chats get for themselves: `ready` makes one ready, `stop` ends that. */
  newFolders: Pick<ReturnType<typeof newFoldersOn>, 'ready' | 'stop'>;
  turnFiles: Pick<TurnFiles, 'undo' | 'again' | 'layOut'>;
  /** Gives back the id of the chat it is now. */
  takeOver(order: Of<'take-over'>): Promise<string>;
  /** Gives a chat its rows that came without them. */
  bring?(chatId: string): Promise<void>;
  remove(chatId: string): Promise<void>;
  news?: DraftPorts['news'];
}

/** An order for what runs now names it. One that comes late, over a line that was dead for a while, must not stop what the person has never seen. */
export function insistOnTurn(store: Store, action: Action): void {
  if (action.type !== 'stop' || action.since === undefined) return;
  const chat = store.chats.get(action.chatId);
  if (!chat) return;
  // A question that is open moves `since` on while the turn stays the same.
  const runsSince = chat.turnId ? store.rowsOf(chat.id, [chat.turnId])[0]!.at : chat.since;
  if (runsSince === null || runsSince > action.since) refuse('moved-on', 'What you wanted to stop is over already. Nothing was stopped.');
}

const longestTitle = 80;
const titleOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, longestTitle).trim();
const isGoal = (action: Action): action is GoalAction => action.type.startsWith('goal-');
const isSurface = (action: Action): action is SurfaceAction => action.type.startsWith('surface-');

/**
 * Everything a person can do. It comes back once it is on disk, and never waits for an agent, but where only the agent can say if it could be
 * done. The same action a second time, after a line broke, does nothing more and is no error.
 */
export function actOn({ store, settings, chats, files, home, grounds, now, abilitiesOf, settled = (_, __, options) => options, labelOf, terminals, shared, onGoal, onWritten, onGoals, onWorkflow, undoRule, answerOwn, onSurface, makeFolder, findFolder, newFolders, turnFiles, takeOver, bring, remove, news }: ActPorts) {
  const { queue, questions } = chats;
  const move = movingOn({ store, chats });
  const wayAgain = wayAgainOn({ store, chats, turnFiles, now });

  async function abilitiesFor(adapter: string, options: Partial<AgentOptions> = {}): Promise<Abilities> {
    const abilities = await abilitiesOf(adapter).catch((error) => {
      if (error.code === 'no-agent') refuse('no-agent', error.message);
      throw error;
    });
    if (options.permission && !abilities.permissions.includes(options.permission)) refuse('cannot', 'This agent has nothing for the chosen permission.');
    return abilities;
  }

  const projectOf = (projectId: string): ProjectLine => store.projects.list().find(({ id }) => id === projectId) ?? refuse('no-project', 'There is no such project.');

  /** `from` is not taken over: what comes in here was written by a person, and nothing else says so. A schedule leaves it out. */
  function messageOf(chatId: string, { id, text, files: given, later }: Outgoing): Outgoing {
    if (!text.trim() && given.length === 0) refuse('empty', 'There is nothing in this message.');
    return { id, text, files: files.take(chatId, given), from: 'person', ...(later && { later }) };
  }

  /** Who works on a goal, where its workflow says so. What it may do stays what the person chose, or the next narrower mode this agent has. */
  async function asIts({ adapter, model, effort }: StepAgent, { adapter: before, options }: { adapter: string; options: AgentOptions }): Promise<{ adapter: string; options: AgentOptions }> {
    const { permissions } = await abilitiesFor(adapter);
    const permission = modeFor(options.permission, permissions) ?? refuse('cannot', 'This agent has nothing for the chosen permission.');
    return { adapter, options: { ...forAgent(options), model, effort, permission, ...(adapter !== before && { fast: false, account: undefined }) } };
  }

  /** `ready` runs when the chat is there and its agent knows nothing yet: a goal opened then is told in the first words, and starts from an untouched folder. */
  async function begin({ chatId, projectId, message, ownFolder, from, folder, folders, compared, level, workflow, goal, ...chosen }: Of<'chat-begin'>, ready?: () => Promise<unknown>): Promise<void> {
    checkId(chatId);
    const first = messageOf(chatId, message);
    const there = store.chats.get(chatId);
    const its = there || workflow === undefined ? undefined : typeof workflow === 'object' ? workflow : (settings.workflows().find(({ id }) => id === workflow) ?? refuse('cannot', noWorkflow));
    // Models that are compared were each chosen for that.
    const agent = goal && !there && !compared ? (its ?? (level === undefined ? settings.of(projectId).workflow : null))?.agent : undefined;
    const { adapter, options: wished } = there ?? (agent ? await asIts(agent, chosen) : chosen);
    const options = there ? wished : settled(adapter, projectId, wished);
    const { seen } = await abilitiesFor(adapter, options);
    const say = async () => {
      if (goal && seen !== 'terminal') return sendGoal(chatId, first, ready!);
      await ready?.();
      return seen === 'terminal' ? terminals.send(chatId, first) : void queue.send(chatId, first);
    };
    if (store.chats.get(chatId)) return goal ? chats.alone(chatId, say) : say();
    const project = projectOf(projectId);
    const further = folders ? furtherIn(folders) : [];
    const words = titleOf(issueIn(message.text)?.title ?? '') || firstName(message.text, message.files.map(({ name }) => name));
    // All of them begin with the same words, so each says first whose it is.
    const title = compared ? titleOf(`${compared.name.replaceAll(': ', ' ')}: ${words}`) : words;
    // One after the other: pressed twice, it makes one folder.
    await chats.alone(chatId, async () => {
      if (store.chats.get(chatId)) return say();
      const inPlace = { folder: projectId === looseProject ? privateFolder(project.path, chatId) : project.path, branch: null, cutFrom: null };
      const hasFolder = ownFolder && projectId !== looseProject;
      const isNew = hasFolder && folder === undefined;
      const { notes = [], ...place }: Omit<Awaited<ReturnType<typeof makeFolder>>, 'branch'> & { branch: string | null } =
        isNew ? await makeFolder(project, title, from) : hasFolder ? await findFolder(project, folder!) : inPlace;
      store.inOne(() => {
        store.chats.add({ id: chatId, projectId, title, adapter, options: sound(options), ...place, createdAt: now(), ...(compared && { compared: compared.id }) });
        settings.fix(chatId, projectId, level, its);
        setFurther(chatId, further);
        noteName(store, chatId, compared ? 'person' : 'first');
        tieByWords(store, chatId, message.text);
        if (isNew) folderIsNew(store, chatId);
        for (const note of notes) chats.say(chatId, 'info', note);
        if (seen !== 'terminal' && !ready) queue.send(chatId, first);
      });
      if (seen === 'terminal') {
        await newFolders.ready(chatId);
        await ready?.();
        await terminals.begin(chatId, first);
      } else if (ready) await say();
    });
  }

  const furtherIn = (folders: string[]) => folders.map((folder) => furtherFolder(folder, { home, grounds }));
  function setFurther(chatId: string, folders: string[]): void {
    const { folder, runOver } = store.chats.get(chatId)!;
    const others = [...new Set(folders)].filter((one) => one !== realOf(folder));
    store.settings.set(chatId, furtherFolders, others.length > 0 ? others : null);
    // An agent is told its folders when it is started.
    store.chats.change(chatId, { runStale: !runOver });
  }

  /** `as` is what it was begun as, and stays. So does the account: its session lies there. */
  async function change({ id, adapter }: Chat, { as: _, account: __, ...part }: Partial<AgentOptions>): Promise<void> {
    const abilities = await abilitiesFor(adapter, part);
    changeOptions(store, id, part, abilities, now());
  }

  async function changeAgent({ chatId, adapter, options }: Of<'change-agent'>): Promise<void> {
    const { seen } = await abilitiesFor(adapter, options);
    await chats.alone(chatId, async (endRunner) => {
      const { adapter: before, turnId, background, parentChatId } = store.chats.get(chatId)!;
      // Pressed twice.
      if (before === adapter) return;
      if (parentChatId !== null) refuse('cannot', 'A subagent keeps its agent.');
      const wasSeen = await abilitiesOf(before).then((its) => its.seen, () => undefined);
      if (seen === 'terminal' || wasSeen === 'terminal') refuse('cannot', 'An agent that works in its own terminal cannot share a chat with another one.');
      if (chats.isBusy(chatId) || turnId || background.length > 0) refuse('busy', 'The agent is at work. Stop it first.');
      const [its, other] = await Promise.all([labelOf(adapter), labelOf(before).catch(() => before)]);
      await endRunner();
      store.inOne(() => {
        const since = newId();
        const chat = store.chats.get(chatId)!;
        const isBack = putInPlace(store, chat, { adapter, options: settled(adapter, chat.projectId, options) }, since);
        chats.say(chatId, 'info', (say) => say('chat.agentCame', { agent: its, before: other }), {
          itemId: since, more: (say) => [say(isBack ? 'chat.agentBack' : 'chat.agentTold', { agent: its, before: other }), say('chat.agentLacks', { before: other })].join('\n'),
        });
      });
    });
  }

  /** The next runner of a chat takes `session` up, to the end of the row `last` or to its own end without one. Null: the agent knows nothing of it. */
  function takeUp(chatId: string, session: string | null, last: { itemId: string; isAnswered: boolean } | undefined, abilities: Abilities): void {
    store.chats.change(chatId, { agentSession: session, resumeFrom: session === null ? null : { agentSession: session, upTo: last?.itemId ?? null } });
    const isRemembered = sessionOf(store.chats.get(chatId)!, abilities) !== null;
    if (!isRemembered) store.chats.change(chatId, noSession);
    // There is nothing it could be told.
    if (!isRemembered && toldOf(store, chatId, null) === undefined) return;
    chats.say(chatId, 'info', (say) => say(!isRemembered ? 'chat.beginsAnew' : last?.isAnswered === false ? 'chat.remembersMost' : 'chat.remembers'));
  }

  async function goBack({ chatId, itemId, seen, files: withFiles, agreed }: Of<'go-back'>, adapter: string): Promise<void> {
    const abilities = await abilitiesFor(adapter);
    await chats.alone(chatId, async (endRunner) => {
      if (store.rowsOf(chatId, [itemId]).length === 0) {
        if (store.wasTakenBack(chatId, itemId)) return;
        refuse('no-row', 'This message is not in the chat.');
      }
      if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first.');
      if (seen !== undefined && store.chats.get(chatId)!.changedAt > seen) refuse('moved-on', 'More has come into this chat since you looked, and it would go too. Look at it first.');
      if (withFiles && !agreed) refuse('see-first', 'See first what this does to the files.');
      await endRunner();
      // Before the chat: if this ends in between, the message is still there and can be asked for again.
      const { files: back, step } = withFiles ? await turnFiles.undo(chatId, itemId, agreed!) : { files: [], step: null };
      store.inOne(() => {
        const was = store.chats.get(chatId)!;
        const { agentSession, resumeFrom } = was;
        const earlier = wayAgain.earlierOf(chatId);
        const last = store.lastBefore(chatId, itemId);
        const isKnown = last !== null && isOfThisSession(store, chatId, last.itemId);
        const turns = store.turnsFrom(chatId, itemId);
        const { seq } = store.rewind(chatId, itemId);
        wayAgain.note(was, { step, turns, seq, earlier });
        // What it would go on with is taken back.
        queue.goOnAfterLimit(chatId, false);
        const isIts = isKnown && isOfItsTime(store, chatId, last!.itemId);
        takeUp(chatId, isIts ? (resumeFrom?.agentSession ?? agentSession) : null, last ?? undefined, abilities);
        if (back.length > 0) chats.say(chatId, 'info', (say) => say('chat.filesBack', { files: someOf(say, back) }));
      });
    });
  }

  async function branch({ itemId, newChatId, ownFolder, beside = false }: Of<'branch'>, chat: Chat): Promise<void> {
    checkId(newChatId);
    const abilities = await abilitiesFor(chat.adapter);
    // One after the other: pressed twice, it makes one folder.
    await chats.alone(newChatId, async () => {
      if (store.chats.get(newChatId)) return;
      const mode = beside ? besideMode(chat.options.permission, abilities.permissions) : null;
      // It takes nothing of the turn that runs but what was said. One that could change files would do so under the feet of that turn.
      const mayRunOn = mode !== null && !ownFolder;
      if (!mayRunOn) insistOnRest(chat.id);
      insistOnRow(chat.id, itemId);
      // One that works on a branch of its own goes on from there.
      const place = ownFolder && (await makeFolder(projectOf(chat.projectId), chat.title, chat.branch ? `refs/heads/${chat.branch}` : undefined));
      const laid = place && itemId !== null ? await turnFiles.layOut(chat.id, itemId, place.folder).catch((error) => (console.error(`The files of chat ${chat.id} could not be laid into ${place.folder}:`, error), null)) : undefined;
      try {
        store.inOne(() => {
          copyInto(newChatId, chat.id, itemId, abilities, place, mayRunOn);
          if (laid) chats.say(newChatId, 'info', (say) => (laid.left.length > 0 ? say('chat.filesAsThenBut', { files: someOf(say, laid.left) }) : say('chat.filesAsThen')));
          else if (laid === null) chats.say(newChatId, 'warning', (say) => say('chat.filesOfCommit'));
          if (!beside) return;
          store.settings.set(newChatId, askedBeside, true);
          // In no list before it is asked: should all end in between, nobody finds an empty chat.
          store.chats.change(newChatId, { archivedAt: now(), ...(mode && { options: { ...chat.options, permission: mode } }) });
        });
      } catch (error) {
        // Such as an agent that began to work while the folder was made: then nobody works in it.
        if (place) await removeWorktree(place.folder, { branch: place.branch, into: [place.cutFrom ?? 'HEAD'] }).catch((left) => console.error(`${place.folder} could not be taken away again:`, left));
        throw error;
      }
    });
  }
  const insistOnRest = (chatId: string) => {
    if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
  };
  const insistOnRow = (chatId: string, itemId: string | null) => {
    if (itemId !== null && store.rowsOf(chatId, [itemId]).length === 0) refuse('no-row', 'This message is not in the chat.');
  };
  /** `place`: a folder of its own. No session goes on there: its agent begins anew, with what was said. So it does out of a turn that runs (`mayRunOn`): no agent promises that a session can be copied while it is written. */
  function copyInto(newChatId: string, chatId: string, itemId: string | null, abilities: Abilities, place: Awaited<ReturnType<typeof makeFolder>> | undefined, mayRunOn = false): void {
    const { id, projectId, title, adapter, options, folder, branch: gitBranch, cutFrom, start, model, agentSession, resumeFrom } = store.chats.get(chatId)!;
    insistOnRow(id, itemId);
    if (!mayRunOn) insistOnRest(id);
    const isAtWork = chats.isBusy(id);
    const own = start && !place ? { ...(isAtWork ? lookedAtAnew(start)! : start), moreFolders: [...start.moreFolders, files.folderOf(newChatId)] } : null;
    const from = store.settings.get(id, cameFrom) as { name: string; of: string } | null;
    // The branch of a branch is called by the first of them, unless a person has renamed it.
    const of = from?.name === title ? from.of : title;
    const [taken, say] = [new Set(store.stats.titles().values()), wordsIn(languageIn((one) => store.settings.get('all', one)))];
    let count = 1;
    while (taken.has(say('chat.branch', { count, title: of }))) count++;
    const name = say('chat.branch', { count, title: of });
    store.chats.add({ id: newChatId, projectId, title: name, adapter, options, folder, branch: gitBranch, cutFrom, start: own, model, createdAt: now(), ...place });
    for (const kept of ['way', issueOf]) store.settings.set(newChatId, kept, store.settings.get(id, kept));
    if (place) store.settings.set(newChatId, movedFrom, [folder]);
    store.copyRows(id, newChatId, itemId);
    const session = place || isAtWork ? null : (resumeFrom?.agentSession ?? agentSession);
    const last = itemId === null ? undefined : store.lastBefore(id, itemId);
    const shared = last === undefined ? store.olderRows(id, null, 1).items[0]?.itemId : last?.itemId;
    store.settings.set(newChatId, cameFrom, { chatId: id, itemId: shared ?? null, name, of });
    branchPlace(store, id, newChatId);
    if (last !== undefined) return takeUp(newChatId, last && isOfThisSession(store, id, last.itemId) && isOfItsTime(store, id, last.itemId) ? session : null, last ?? undefined, abilities);
    // All of it: to where the chat itself would be taken up.
    takeUp(newChatId, session, resumeFrom?.upTo ? { itemId: resumeFrom.upTo, isAnswered: true } : undefined, abilities);
  }

  function sleep(chatId: string, until: number | null): void {
    const asks = store.asks.listOpen().some((ask) => ask.chatId === chatId && ask.ask.kind === 'permission');
    if (until !== null && asks) refuse('answer-first', 'The agent waits for a permission. Answer that first.');
    store.chats.change(chatId, { sleepsUntil: until });
  }

  function archive({ id, turnId, background }: Chat, archived: boolean): void {
    if (archived && (turnId || background.length > 0)) refuse('busy', 'The agent is at work. Stop it first.');
    store.inOne(() => {
      if (archived) queue.goOnAfterLimit(id, false);
      else becomesOwn(store, id);
      store.chats.change(id, { archivedAt: archived ? now() : null });
    });
  }

  /** Words for later answer nothing before they go (`onGiven`), and those that come a second time must not answer what was asked since. */
  function written(chatId: string, { later }: Outgoing, take: () => boolean): void {
    store.inOne(() => { if (take() && !(later && later.at > now())) onWritten(chatId); });
  }

  /** Called alone. `open` opens the goal. The tools for it, and the words that it is there, come with the next process of the agent. */
  async function sendGoal(chatId: string, message: Outgoing, open: () => Promise<unknown>, again?: Of<'send'>['again']): Promise<void> {
    // Else it was sent from another page at the same time, and is there already.
    if (!store.goals.get(message.id) && !(again && hasBegun(store, message.id, again))) {
      if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
      if (store.chats.get(chatId)!.background.length > 0) refuse('busy', 'Something still runs in the background. Stop it first, or wait for its end.');
      await open();
    }
    written(chatId, message, () => queue.send(chatId, message));
  }

  /** What waits was changed, and may have become a goal: then that is what it says now. */
  function wishAnew(chatId: string, messageId: string, text: string): void {
    if (store.goals.get(messageId)?.endedAt !== null || !text.trim()) return;
    const { start, runOver } = store.chats.get(chatId)!;
    store.goals.change(messageId, goalIn({ text, files: [] }));
    store.chats.change(chatId, { start: lookedAtAnew(start), runStale: !runOver });
  }

  return async function act(action: Action, by: string, ready?: () => Promise<unknown>): Promise<void> {
    if (isGoal(action)) return onGoal(action, by);
    if (action.type === 'goals-land') return onGoals(action);
    if (isSurface(action)) return onSurface ? onSurface(action, by) : refuse('cannot', 'CinderTrack cannot do this yet.');
    // An order that was carried out once, and comes again after its chat was deleted, makes none anew.
    if (['chat-begin', 'take-over', 'delete'].includes(action.type) && store.deleted.has(action.chatId)) return;
    if (action.type === 'chat-begin') return begin(action, ready);
    if (action.type === 'take-over') {
      checkId(action.chatId);
      projectOf(action.projectId);
      await abilitiesFor(action.adapter, action.options);
      const chatId = await takeOver(action);
      if (chatId === action.chatId) return;
      refuse('taken-over', `This chat is here already: "${store.chats.get(chatId)!.title}".`);
    }
    const { chatId } = action;
    const chat = store.chats.get(chatId) ?? refuse('no-chat', 'There is no such chat.');
    // What is only looked at or written down by a page is no touch of a hand.
    if (action.type !== 'queue-hold') store.chats.change(chatId, { touchedAt: now() });
    if (['go-back', 'branch', 'move', 'change-agent'].includes(action.type)) await bring?.(chatId);
    switch (action.type) {
      case 'send': {
        const staysBeside = action.beside || isFirstAsked(chat, now());
        if ((action.goal && !store.goals.get(action.message.id)) || (action.again && !hasBegun(store, action.message.id, action.again))) {
          // One in a terminal has its process already, and would never hear of it.
          if (chat.parentChatId !== null || (await abilitiesFor(chat.adapter)).seen === 'terminal') refuse('cannot', 'This agent cannot do that.');
          const agent = action.again ? undefined : settings.ofChat(chatId, chat.projectId).workflow?.agent;
          // Its model and effort alone change when the goal opens.
          const isFree = store.goals.openOf([chatId]).every(({ leadChatId }) => leadChatId !== chatId);
          if (agent && agent.adapter !== chat.adapter && isFree) await changeAgent({ type: 'change-agent', chatId, ...(await asIts(agent, chat)) });
          await chats.alone(chatId, () => sendGoal(chatId, messageOf(chatId, action.message), ready!, action.again));
          return becomesOwn(store, chatId);
        }
        if (terminals.holds(chatId) || (await abilitiesOf(chat.adapter).then(({ seen }) => seen === 'terminal', () => false))) {
          await terminals.send(chatId, messageOf(chatId, action.message));
          if (!staysBeside) becomesOwn(store, chatId);
          return onWritten(chatId);
        }
        return written(chatId, action.message, () => {
          const isNew = queue.send(chatId, messageOf(chatId, action.message));
          if (isNew && !staysBeside) becomesOwn(store, chatId);
          return isNew;
        });
      }
      case 'steer': {
        const abilities = await abilitiesFor(chat.adapter);
        return written(chatId, action.message, () => {
          const isNew = queue.steer(chatId, messageOf(chatId, action.message), abilities.steer, action.now && abilities.now);
          becomesOwn(store, chatId);
          return isNew;
        });
      }
      case 'stop':
        // Asked of nobody: a chat can be stopped also when its agent is no longer known.
        if (terminals.holds(chatId)) return terminals.stop(chatId);
        newFolders.stop(chatId);
        return queue.stop(chatId);
      case 'stop-background':
        // Without a runner there is no background, so it has stopped.
        if (!chat.runOver) store.outbox.command(chatId, { type: 'stop-background', backgroundId: action.backgroundId }, now());
        return;
      case 'answer':
        if (answerOwn?.(chatId, action.askId, action.answer, by)) return;
        return questions.answer(chatId, action.askId, action.answer, by);
      case 'rule-undo':
        return undoRule(chatId, action.askId);
      case 'change': {
        const { permission, ...others } = action.options;
        // An older page asks for one that only reads, which would leave the fence.
        const isHeld = permission !== undefined && chat.options.permission === 'fenced' && store.settings.get(chatId, askedBeside) === true;
        return isHeld && Object.keys(others).length === 0 ? undefined : change(chat, isHeld ? others : action.options);
      }
      case 'change-agent':
        await changeAgent(action);
        return becomesOwn(store, chatId);
      case 'fold':
        if (!(await abilitiesFor(chat.adapter)).fold) refuse('cannot', 'This agent cannot compact its context.');
        if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
        store.outbox.command(chatId, { type: 'fold', keep }, now());
        return;
      case 'fresh': {
        const { seen, resume } = await abilitiesFor(chat.adapter);
        if (seen === 'terminal' || !resume) refuse('cannot', 'This agent cannot do that.');
        if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
        // It hangs on the runner, which would go on with the old session.
        if (store.chats.get(chatId)!.background.length > 0) refuse('busy', 'Something still runs in the background. Stop it first, or wait for its end.');
        // It has no session to write anything down.
        if (chat.agentSession === null && chat.resumeFrom === null) return;
        return void queue.send(chatId, { id: newId(), text: order('handOver'), files: [], from: 'app' });
      }
      case 'clear': {
        const { seen, resume } = await abilitiesFor(chat.adapter);
        if (seen === 'terminal' || !resume) refuse('cannot', 'This agent cannot do that.');
        return chats.alone(chatId, async (endRunner) => {
          insistOnRest(chatId);
          if (store.chats.get(chatId)!.background.length > 0) refuse('busy', 'Something still runs in the background. Stop it first, or wait for its end.');
          await endRunner();
          store.inOne(() => {
            clearChat(store, chatId, now());
            queue.goOnAfterLimit(chatId, false);
            forgetOthers(store, chatId);
          });
        });
      }
      case 'workflow':
        if (chat.parentChatId !== null) refuse('cannot', 'This agent cannot do that.');
        return onWorkflow(chatId, action.workflow);
      case 'folders': {
        const further = furtherIn(action.folders);
        return store.inOne(() => setFurther(chatId, further));
      }
      case 'move':
        return move(action);
      case 'fold-early':
        store.chats.change(chatId, { keepsWhole: !action.on });
        return;
      case 'queue-change':
        return store.inOne(() => { queue.change(chatId, action.messageId, action.text); wishAnew(chatId, action.messageId, action.text); });
      case 'queue-hold':
        return queue.hold(chatId, action.messageId, action.by, action.held);
      case 'queue-move':
        return queue.move(chatId, action.messageId, action.to);
      case 'queue-later':
        return queue.later(chatId, action.messageId, action.later);
      case 'queue-join':
        return queue.join(chatId, action.messageId);
      case 'queue-split':
        checkId(action.newId);
        return store.inOne(() => { queue.split(chatId, action.messageId, action.texts, action.newId); wishAnew(chatId, action.messageId, action.texts[0]); });
      case 'queue-take-back':
        return queue.takeBack(chatId, action.messageId);
      case 'queue-go-on':
        return queue.goOn(chatId);
      case 'go-on-after-limit':
        return queue.goOnAfterLimit(chatId, action.on);
      case 'draft':
        return takeDraft({ store, files, now, news }, chat, action);
      case 'name': {
        const title = titleOf(action.title) || refuse('empty', 'A chat needs a name.');
        store.inOne(() => {
          store.chats.change(chatId, { title });
          noteName(store, chatId, 'person');
        });
        return;
      }
      case 'seen':
        if (chat.unread) store.chats.change(chatId, { unread: false });
        return;
      case 'unseen':
        if (!chat.unread) store.chats.change(chatId, { unread: true });
        return;
      case 'pin':
        store.chats.change(chatId, { pinned: action.pinned });
        return;
      case 'sleep':
        return sleep(chatId, action.until);
      case 'archive':
        return archive(chat, action.archived);
      case 'go-back':
        return goBack(action, chat.adapter);
      case 'files-back':
        return wayAgain.filesBack(action);
      case 'back-undo':
        return wayAgain.undo(action);
      case 'issue':
        return tie(store, chatId, action.issue);
      case 'mute':
        return store.inOne(() => {
          store.settings.set(chatId, muted, action.muted || null);
          store.chats.tellAgain(chatId);
        });
      case 'terminal':
        return action.on ? shared.open(chatId) : shared.close(chatId);
      case 'branch':
        return store.deleted.has(action.newChatId) ? undefined : branch(action, chat);
      case 'delete':
        return remove(chatId);
    }
  };
}
