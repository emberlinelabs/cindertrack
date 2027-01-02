import { isDeepStrictEqual } from 'node:util';
import { payerOf } from '../../protocol/accounts.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Goal, GoalLine, Landing, Level, ProofKind, ProofPicture } from '../../protocol/goals.ts';
import type { LandingStep } from '../../protocol/landing.ts';
import { movedOn, workedIn } from '../../protocol/worked.ts';
import type { StepAgent, Workflow } from '../../protocol/workflows.ts';
import { newId } from '../../protocol/ids.ts';
import { order } from '../../protocol/orders.ts';
import { emptyTree, readDiff } from '../git/diff.ts';
import type { FileDiff } from '../git/hunks.ts';
import { groundOf } from '../git/landed.ts';
import { checkoutOf, contains, spotOf } from '../git/look.ts';
import { between } from '../git/states.ts';
import type { Stuck } from '../git/stuck.ts';
import { beforeTurn } from '../git/undo.ts';
import { nameIn } from '../git/whose.ts';
import type { Chat } from '../store/chats.ts';
import type { GoalChat } from '../store/goals.ts';
import { commitsFirst } from './agent-commits.ts';
import { beforeOn, decidedIn, keepDecided } from './before.ts';
import { bookOf, type GoalNow, isTooOften, type Ports, type Question } from './book.ts';
import { capsOn } from './caps.ts';
import { climbOn } from './climb.ts';
import { clockOn, goesOnFrom } from './clock.ts';
import { carriesOn, stillWanted } from './levels.ts';
import { usesOf, type Standing } from './on-way.ts';
import { holdsOn } from './holds.ts';
import { shownAs, type Note } from './land.ts';
import { backIn, placeIn } from './line-up.ts';
import { broughtBy, endLine } from './landed.ts';
import { allowedOnce, built, onWay, proofsOn, type Claim } from './proofs.ts';
import { move, Refused } from './states.ts';
import { type Out, stillOut } from './still-out.ts';
import { refuse } from '../chats/refuse.ts';
import { lookedAtAnew } from '../chats/start.ts';
import { groundOfGoal, type Sight, sightOf } from './sight.ts';
import { branchOf, headOf, look, marksOf, topOf } from './tree.ts';

const asFile = ({ path, added, removed }: Goal['files'][number]) => ({ path, added, removed });
/** What another chat did in the same folder is not this goal's change. Null: without Git nobody can tell. */
const leftIn = ({ own, apart, isBlind }: Sight): Goal['files'] | null =>
  (isBlind ? null : [...own, ...apart.filter(({ mine, by, committed }) => mine || (by.length === 0 && !committed))].map(asFile));

export type Goals = ReturnType<typeof createGoals>;

/** In which round its agent was reminded that it is not ready; `isSent` false: not, because the person wants to come back to it. */
interface Reminded { round: number; isSent: boolean }

/** So many times an agent may say "ready" without having shown anything new. */
const patience = 3;

/** Why a goal whose person is content does not end: nobody has said so since all was shown, or nobody can tell what is merged, or not all of it holds or is merged. */
export type End = { ok: true } | { ok: false; why: 'word' | 'blind' } | { ok: false; why: 'missing'; missing: ProofKind[] } | { ok: false; why: 'out'; out: Out[] };

/** What a goal is opened with. What is left out comes from the settings of the project. */
export interface Opening {
  id?: string;
  chatId: string;
  title: string;
  wish: string;
  target?: string;
  /** The name of the key that began it. */
  byKey?: string | null;
  /** The share of the week it may use; null: as much as it needs. */
  cap?: number | null;
  /** How it lands. */
  how?: Landing['how'];
}

/**
 * Goals. An agent can `open`, `prove`, `ask` and say `ready`; a person can `answer`, `sendBack`, `drop` and land; `landing`, `done` and
 * `stuck` belong to the core's own landing.
 */
export function createGoals(ports: Ports) {
  const { store, settings, send, mayGoOn, now, nameOf = async (adapter) => adapter } = ports;
  const book = bookOf(ports);
  const beginning = beforeOn({ ...ports, drop: (goalId) => drop(goalId) }, book);
  const caps = capsOn(ports, book);
  const climb = climbOn(ports, book, caps);
  const proofs = proofsOn(ports, book, beginning, climb);
  /** Nobody has answered: its agent goes on with what it recommends, and that stands with the goal. */
  const time = clockOn(ports, book, (goalId, { id, text, options, recommends }) => {
    const { leadChatId } = book.get(goalId);
    mayGoOn(leadChatId);
    store.inOne(() => {
      book.go(goalId, 'working');
      keepDecided(store, goalId, [...decidedIn(store, goalId), { id, question: text, answer: recommends, options, at: now() }]);
      send(leadChatId, order('decided', { choice: recommends }));
    });
  });
  const holds = ports.holdsIn === undefined ? null : holdsOn({ ...ports, place: ports.holdsIn, isWanted: (projectId) => settings.of(projectId).holds, see: (goalId) => see(goalId), goalOf: book.get, isRuled: (goal, command) => ruleOf(goal, command) !== null });
  /** The rule that speaks of a command the core runs again for a goal, as `proofs.ts` sees it. */
  function ruleOf(goal: GoalNow, command: string) {
    const chat = store.chats.get(goal.leadChatId)!;
    return command === settings.of(goal.projectId).tests || proofs.isOwn(goal, command) || chat.options.permission === 'fenced' ? null : (ports.ruleOn?.(chat, command) ?? null);
  }
  /** Refused "ready" since the last proof. shortcut: begins anew with the core, which costs an agent two more tries at most. */
  const refusals = new Map<string, number>();

  /** Before its first note a landing lets the turns of its own chats end: those in its checkout, as `chatsBeside` in `landings.ts` has them. */
  function stepOf({ id, leadChatId, folder }: GoalNow): LandingStep {
    const note = store.settings.get(id, 'landing') as Note | null;
    if (note) return shownAs[note.step];
    const placeOf = (one: string) => checkoutOf(one) ?? one;
    const isWaitedFor = (chatId: string) => {
      const chat = store.chats.get(chatId)!;
      return (chat.turnId !== null || store.outbox.awaitsTurn(chatId)) && (chatId === leadChatId || placeOf(chat.folder) === placeOf(folder));
    };
    return store.chats.family(store.goalChats.ofGoal(id).map(({ chatId }) => chatId)).some(isWaitedFor) ? 'wait' : 'commit';
  }

  function line(goal: GoalNow): GoalLine {
    const chat = store.chats.get(goal.leadChatId)!;
    const { question } = goal;
    const byKey = store.settings.get(goal.id, 'byKey') as string | null;
    const known = holds?.of(goal);
    const alone = decidedIn(store, goal.id).length;
    return {
      id: goal.id,
      projectId: goal.projectId,
      leadChatId: goal.leadChatId,
      title: goal.title,
      state: goal.state,
      round: goal.round,
      // One asked by an older core has no id.
      question: question && { id: question.id ?? '', text: question.text, options: question.options, ...(question.about.kind === 'command' && { command: question.about.command }), ...(question.pictures && { pictures: question.pictures }), ...(question.recommends !== undefined && { recommends: question.recommends }), ...(question.goesOnAt !== undefined && { goesOnAt: question.goesOnAt }) },
      known: proofs.known(goal).map(({ kind, ok, value }) => ({ kind, ok, ...(value !== undefined && { value }) })),
      adapter: chat.adapter,
      model: chat.model ?? chat.options.model,
      doing: goal.endedAt === null ? chat.doing : null,
      used: goal.usedShare,
      ...((goal.state === 'ready' || goal.state === 'landing') && placeIn(store, goal.id, now())),
      ...(goal.state === 'ready' && commitsFirst(store, goal) && { commitsFirst: true as const }),
      ...(goal.state === 'landing' && { step: stepOf(goal) }),
      ...(byKey !== null && { byKey }),
      ...(known && { tried: known.state === 'running' ? known.pieces.filter(({ held }) => held !== null).length : -1 }),
      ...(alone > 0 && { decidedAlone: alone }),
      ...(goal.state === 'done' && { ...backIn(store, goal.id), ...(store.settings.get(goal.id, 'landedAlone') === true && { landedAlone: true as const }) }),
      changedAt: goal.changedAt,
      ...(goal.state === 'working' && { since: movedOn(goal.changedAt, store.pauses(chat.id)) }),
      startedAt: goal.createdAt,
    };
  }

  /**
   * Each chat once, with the last round it worked in. A helper with a folder of its own is no chat of the goal, since what it runs there says
   * nothing about the goal's files; of it no round is known, and it stands with the present one.
   */
  function turnsOf(goal: GoalNow): Goal['turns'] {
    const known = store.goalChats.ofGoal(goal.id);
    const byChat = new Map(known.map((one) => [one.chatId, one]));
    for (const parentId of [...byChat.keys()]) {
      for (const { id: chatId, goalId } of store.helpers.ofParent(parentId)) {
        if (goalId === goal.id && !byChat.has(chatId)) byChat.set(chatId, { goalId, chatId, round: goal.round, role: 'maker' });
      }
    }
    return [...byChat.values()].map(({ chatId, round, role }) => {
      const chat = store.chats.get(chatId)!;
      const { share, turns } = caps.spentBy(new Set([chatId]), goal.createdAt, goal.endedAt ?? undefined);
      const pauses = store.pauses(chatId);
      const took = turns.filter((turn) => turn.chatId === chatId).reduce((sum, { from, to }) => sum + workedIn(from, to ?? now(), pauses), 0);
      const rounds = [...new Set(known.filter((one) => one.chatId === chatId).map((one) => one.round))];
      return { chatId, round, ...(rounds.length > 0 && { rounds }), role, adapter: chat.adapter, model: chat.model ?? chat.options.model, took, used: share };
    });
  }

  function paidFor(goal: GoalNow): Pick<Goal, 'paid'> {
    const { paid } = caps.ofGoal(goal);
    return paid ? { paid: paid.price } : {};
  }

  /** Null: it is over, and its folder belongs to other work. */
  const see = async (goalId: string): Promise<Sight | null> => (book.get(goalId).endedAt === null ? proofs.see(goalId) : null);

  /** What stands beside the goal's own files in the person's checkout, with what has to be known to take it along. */
  function apartOf(goal: GoalNow, sight: Sight): Goal['apart'] {
    const late = new Set(goal.state === 'ready' ? proofs.changed(goal.id, sight, sight.apart.map(({ path }) => path)) : []);
    return sight.apart.map(({ id, mine, ...file }) => ({ ...file, mark: id, late: late.has(file.path) }));
  }

  /** What is said of a goal are the person's own words. But one that a program began may be spoken for by its key, and that is nobody's will. */
  const isTheirs = (goalId: string) => !store.settings.get(goalId, 'byKey');

  /** Without what `landings.ts` has to say of it. */
  async function page(goalId: string, given?: Sight | null): Promise<Omit<Goal, 'lands' | 'ignored' | 'stuck' | 'landed' | 'takesBack'>> {
    // After its end what it was landed with is what counts.
    const sight = given === undefined ? await see(goalId) : given;
    const goal = book.get(goalId);
    const known = holds?.of(goal);
    const decided = decidedIn(store, goalId);
    const workflow = sight ? proofs.steps(goalId, sight) : goal.state === 'done' ? proofs.stepsKept(goalId) : null;
    return {
      ...line(goal),
      wish: goal.wish,
      proofs: store.proofs.ofGoal(goalId).map(({ goalId: _, ...proof }) => proof),
      files: sight ? sight.own.map(asFile) : ((store.settings.get(goalId, 'files') ?? []) as Goal['files']),
      apart: sight ? apartOf(goal, sight) : [],
      turns: turnsOf(goal),
      ...paidFor(goal),
      cap: goal.capShare,
      branch: goal.branch,
      landing: goal.land,
      missing: sight ? proofs.wanted(goalId, sight).missing : [],
      ...(workflow && { workflow }),
      ...proofs.tested(goal),
      ...(known && { holds: known }),
      ...(decided.length > 0 && { decided }),
      ...(climb.efforts(goalId).length > 0 && { efforts: climb.efforts(goalId) }),
    };
  }

  function done(goalId: string): void {
    const endedAt = store.settings.get(goalId, 'endedFirst') as number | null;
    store.inOne(() => {
      book.go(goalId, 'done');
      if (endedAt !== null) store.goals.change(goalId, { endedAt });
    });
  }

  /** The drawing knows one way out, from `working`; a goal that asks or is ready takes the step back to it first. */
  function drop(goalId: string): void {
    store.inOne(() => {
      const { state } = book.get(goalId);
      if (state === 'needs-you' || state === 'ready') book.go(goalId, 'working');
      book.go(goalId, 'dropped');
    });
    proofs.stop(goalId);
    refusals.delete(goalId);
  }

  /** It went back to work only because files changed, perhaps by another chat, and nothing came of it since. */
  function wasReady(goalId: string): boolean {
    const { state, changedAt } = book.get(goalId);
    return state === 'working' && store.settings.get(goalId, 'wasReady') === changedAt;
  }

  /** The question that stands makes room for this one. */
  function askInstead(goalId: string, question: Omit<Question, 'id'>): void {
    store.inOne(() => {
      book.go(goalId, 'working');
      book.ask(goalId, question);
    });
  }

  /** The person wants to see what there is, whatever is not proven of it: its page says that. */
  async function showAsItIs(goalId: string): Promise<void> {
    const sight = await proofs.see(goalId);
    store.inOne(() => {
      if (book.get(goalId).state === 'needs-you') book.go(goalId, 'working');
      book.go(goalId, 'ready');
      store.settings.set(goalId, 'files', sight.own.map(asFile));
      proofs.landsBy(goalId, sight, true);
    });
  }

  /** All that was asked for is shown. To be called within one step; then `ports.onReady`. */
  function becomesReady(goalId: string, sight: Sight): void {
    book.go(goalId, 'ready');
    store.settings.set(goalId, 'files', sight.own.map(asFile));
    // A core that ends right here leaves it to the next one.
    store.settings.set(goalId, 'toJudge', true);
    climb.takeDue(goalId);
    refusals.delete(goalId);
    const how = proofs.landsBy(goalId, sight);
    // What a program began lands as that said.
    if (how === null || !isTheirs(goalId)) return;
    const { landing } = settings.of(book.get(goalId).projectId);
    store.goals.change(goalId, { land: { ...landing, how: how === 'alone' ? 'merge' : how === 'project' || how === 'pressed' ? landing.how : how } });
  }

  const askStep = (goalId: string, sight: Sight, { id, question }: Extract<Standing, { kind: 'ask' }>): void => store.inOne(() => {
    proofs.asks(goalId, sight);
    // Seen before the answer.
    const pictures = proofs.pictures(book.get(goalId));
    book.ask(goalId, { text: question, options: [book.say()('goal.step.yes'), book.say()('goal.step.no')], ...(pictures.length > 0 && { pictures }), about: { kind: 'step', stepId: id } });
  });

  /** The person said yes to a question of the workflow: it goes on behind it, and only what an agent has to do goes to its agent. */
  async function agreedTo(goalId: string, questionId: string, stepId: string): Promise<void> {
    const sight = await proofs.see(goalId);
    // They saw the files as they were. Changed since, it is asked again when all before it is shown again.
    const isSame = proofs.isAsAsked(goalId, sight) && proofs.asksNext(goalId, sight)?.id === stepId;
    const isReady = store.inOne(() => {
      book.stillAsks(goalId, questionId);
      if (book.get(goalId).question === null) throw new Refused('goal-state', 'This goal asks nothing any more.');
      if (isSame) proofs.agreeTo(goalId, stepId);
      const { title, leadChatId } = book.get(goalId);
      const { says, isDone } = proofs.wanted(goalId, sight);
      const next = proofs.asksNext(goalId, sight);
      if (!next && !isDone) mayGoOn(leadChatId);
      book.go(goalId, 'working');
      if (next) askStep(goalId, sight, next);
      else if (isDone) becomesReady(goalId, sight);
      else send(leadChatId, order('goOn', { title, wanted: says }));
      return isDone;
    });
    if (isReady) ports.onReady?.(goalId);
  }

  /**
   * Its agent has ended its turn, and nobody works on it any more. Where the level lets the core carry on it reminds the agent, once in a round and
   * within the caps; else, and after that, the person is asked. `isStill`: whether it is so now, after the files were looked at.
   */
  /** True: its agent goes on by itself, and nobody was asked. */
  async function stoppedShort(goalId: string, how: 'done' | 'stopped' | 'failed', { mayRemind = false, isStill = () => true }: { mayRemind?: boolean; isStill?: () => boolean } = {}): Promise<boolean> {
    const { adapter } = store.chats.get(book.get(goalId).leadChatId)!;
    const [sight, agent] = [await proofs.see(goalId), await nameOf(adapter)];
    const goal = book.get(goalId);
    if (goal.state !== 'working' || !isStill()) return false;
    const { leadChatId, projectId, round, title } = goal;
    const { missing, says, isUnbuilt } = proofs.wanted(goalId, sight);
    const asks = how === 'done' ? proofs.asksNext(goalId, sight) : null;
    if (asks) return askStep(goalId, sight, asks), false;
    const way = settings.ofChat(leadChatId, projectId);
    const last = store.settings.get(goalId, 'reminded') as Reminded | null;
    const goOnClimbed = () => {
      climb.takeDue(goalId);
      send(leadChatId, order('climbed', { title, wanted: says }));
      return true;
    };
    if (how === 'done' && climb.isDue(goalId)) return store.inOne(goOnClimbed);
    if (mayRemind && how === 'done' && last?.round !== round && carriesOn(way) && caps.left(goal) > 0) {
      return store.inOne(() => {
        store.settings.set(goalId, 'reminded', { round, isSent: true } satisfies Reminded);
        send(leadChatId, order('reminded', { title, wanted: says }));
        return true;
      });
    }
    // Whoever chose to climb has said with it that the agent may go on.
    if (how === 'done' && store.inOne(() => climb.fact(goalId, { id: `stopped:${round}:${climb.efforts(goalId).length}`, why: 'stopped' }) && goOnClimbed())) return true;
    const say = book.say();
    const known = proofs.known(goal);
    const [red, unseen] = [true, false].map((isRed) => missing.filter((kind) => known.some((proof) => proof.kind === kind && !proof.ok) === isRed).map((kind) => say(`goal.kinds.${kind}`))) as [string[], string[]];
    const text = [
      say(`goal.left.${how === 'done' && last?.round === round && last.isSent ? 'reminded' : how}`, { agent }),
      ...(red.length > 0 ? [say('goal.left.red', { red })] : []),
      ...(isUnbuilt || unseen.length > 0 ? [say('goal.left.missing', { missing: [...(isUnbuilt ? [say('goal.kinds.built')] : []), ...unseen] })] : []),
      ...(missing.length === 0 && !isUnbuilt ? [say('goal.left.proven')] : []),
    ].reduce((first, next) => say('together', { first, next }));
    book.ask(goalId, { text, options: [say('goal.goOn'), say('goal.asItIs'), say('goal.giveUpMore')], about: { kind: 'left', missing, says } });
    return false;
  }

  /** A check of the workflow has failed more often than the person allows. */
  async function failedTooOften(goalId: string, check: Standing): Promise<void> {
    const { missing, says } = proofs.wanted(goalId, await proofs.see(goalId));
    if (book.get(goalId).state !== 'working') return;
    const say = book.say();
    const what = check.kind === 'check' ? say(`goal.kinds.${check.does === 'read' ? 'read' : 'tried'}`) : 'command' in check && check.command !== null ? check.command : say('goal.kinds.tests');
    book.ask(goalId, { text: say('goal.step.tooOften', { step: what }), options: [say('goal.goOn'), say('goal.asItIs'), say('goal.giveUpMore')], about: { kind: 'left', missing, says, tooOften: true } });
  }

  type Place = Pick<GoalNow, 'folder' | 'branch' | 'cutFrom'>;
  /**
   * Where a goal that begins in this place stands. An agent often works first and opens its goal then: with the chat whose turn runs, the goal begins
   * with the message that began the turn. `before`: files of the person's own checkout that were being changed already. What stays so is not the goal's.
   */
  async function startOf({ folder, branch, cutFrom }: Place, chat?: Chat) {
    const head = await headOf(folder);
    const opener = chat?.turnId && head !== null ? store.openerOf(chat.id) : null;
    const turn = opener ? await beforeTurn(folder, chat!.id, opener) : null;
    // Somebody may have gone to another branch meanwhile.
    const base = turn && (turn.head === null || (await contains(folder, head!, turn.head))) ? turn.head : head;
    const since = turn?.at ?? (opener ? (store.rowsOf(chat!.id, [opener])[0]?.at ?? null) : null);
    return { base, since, cutFrom: branch === null ? await branchOf(folder) : cutFrom, before: branch === null ? await openBefore(folder, base, turn, chat?.id, since) : {} };
  }

  async function openBefore(folder: string, base: string | null, turn: Awaited<ReturnType<typeof beforeTurn>>, chatId?: string, since?: number | null): Promise<Record<string, string>> {
    const files = (await look(folder, base)).files ?? [];
    const top = files.length > 0 ? await topOf(folder) : null;
    if (top === null) return {};
    const marks = await marksOf(folder, files.map(({ path }) => path));
    // No file has this one, so it was being changed, and is not any more what it was.
    const other = '';
    if (!turn) {
      if (since == null) return marks;
      // Nobody kept how it was. What the chat was seen to write since may have been the person's too.
      const wrote = new Set(store.deedsSince(since).flatMap((deed) => (deed.chatId === chatId ? (nameIn(top, deed.path) ?? []) : [])));
      return Object.fromEntries(Object.entries(marks).map(([file, mark]) => [file, wrote.has(file) ? other : mark]));
    }
    const stood = await between(top, turn.head ?? (await emptyTree(top)), turn.state);
    const isLeft = new Set(turn.left.map(({ path }) => path));
    return Object.fromEntries(files.flatMap(({ path, id }) => {
      const was = stood.get(path);
      if (!was && !isLeft.has(path)) return [];
      return [[path, !was || id === `${was[1]?.mode ?? '000000'} ${was[1]?.id ?? '0'.repeat(id.length - 7)}` ? marks[path]! : other]];
    }));
  }

  /** `isFault`: the work was not good enough, and not only something was wanted otherwise. `text` may be made once the new round has begun. */
  function sendBack(goalId: string, text: string | (() => string), theirs = isTheirs(goalId), isFault = true): void {
    const { state, round, leadChatId } = book.get(goalId);
    store.inOne(() => {
      // Only from `ready`: the other way to `working` is an answer.
      if (state !== 'ready') throw new Refused('goal-state', 'Only a goal that is ready for review can be sent back.');
      mayGoOn(leadChatId);
      book.go(goalId, 'working', { round: round + 1 });
      store.settings.set(goalId, 'backAt', now());
      store.goalChats.add({ goalId, chatId: leadChatId, round: round + 1, role: 'maker' });
      if (isFault) climb.fact(goalId, { id: `back:${round + 1}`, why: 'sent-back' });
      send(leadChatId, typeof text === 'string' ? text : text(), theirs);
    });
    refusals.delete(goalId);
  }

  /**
   * A schedule begins the next round in this place, once the last one has landed or came to nothing. Gives back what writes that down, for one
   * step with the first message of the chat. `cap` null: as for every goal of the project. What was used before does not count for it.
   */
  async function again(goalId: string, { folder, branch, ...its }: Place, cap: number | null): Promise<(chatId: string) => { round: number }> {
    const seen = book.get(goalId).round;
    const { before, since: _, ...start } = await startOf({ folder, branch, ...its });
    return (chatId) => {
      // Somebody else may have begun one meanwhile.
      book.stillIn(goalId, seen);
      const { state, projectId, ...goal } = book.get(goalId);
      if (state !== 'done' && state !== 'working') throw new Refused('goal-state', 'No other round of this goal can begin as it stands now.');
      const round = goal.round + 1;
      book.again(goalId, { round, leadChatId: chatId, folder, branch, ...start, capShare: cap ?? settings.of(projectId).caps.goal });
      for (const name of ['landing', 'landed', 'stuck', 'large', 'files', 'stuckBack', 'landedAlone', 'proven', 'also', 'bring', 'beside', 'endedFirst', 'asIs', 'since', 'backAt', 'decided', 'climb', 'efforts', allowedOnce, built, onWay]) store.settings.set(goalId, name, null);
      store.settings.set(goalId, 'before', before);
      store.goalChats.add({ goalId, chatId, round, role: 'maker' });
      climb.begin(goalId);
      refusals.delete(goalId);
      return { round };
    };
  }

  /** The person wants something else than what its agent went on with. What it has made of that already becomes a round of its own. */
  async function decideAnew(goalId: string, decidedId: string, text: string): Promise<void> {
    const its = () => decidedIn(store, goalId).find(({ id }) => id === decidedId) ?? refuse('moved-on', book.say()('goal.decidedGone'));
    const goal = book.get(goalId);
    const { state, leadChatId } = goal;
    const { question, answer: was } = its();
    /** What is left of them; within the step that tells its agent. */
    const settled = () => { its(); return decidedIn(store, goalId).filter(({ id }) => id !== decidedId); };
    if (text === was) return keepDecided(store, goalId, settled());
    if (state === 'landing' || state === 'dropped') throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
    const words = order('decidedAnew', { question, was, answer: text });
    if (state === 'ready') {
      return store.inOne(() => {
        keepDecided(store, goalId, settled());
        sendBack(goalId, words, false, false);
      });
    }
    mayGoOn(leadChatId);
    if (state !== 'done') {
      return store.inOne(() => {
        keepDecided(store, goalId, settled());
        send(leadChatId, words);
      });
    }
    // Its code has landed: the chat goes on from where it works now.
    const chat = store.chats.get(leadChatId)!;
    if (store.goals.openOf([leadChatId]).some((other) => other.leadChatId === leadChatId)) refuse('cannot', book.say()('goal.chatBusy'));
    const begin = await again(goalId, chat, null);
    store.inOne(() => {
      const left = settled();
      begin(leadChatId);
      keepDecided(store, goalId, left);
      store.chats.change(leadChatId, { archivedAt: null });
      send(leadChatId, words);
    });
  }

  /** A round without anything to land is over without a landing. `files`: what it changed, where that is merged already. */
  function nothing(goalId: string, files: Goal['files'] = []): void {
    store.inOne(() => {
      if (book.get(goalId).state === 'working') book.go(goalId, 'ready');
      store.settings.set(goalId, 'files', files);
      book.go(goalId, 'landing');
      book.go(goalId, 'done');
    });
  }

  /** The model and effort its workflow names, from the next turn on. Another agent takes a chat over only before it is given a goal: this one is at work. */
  function asItsWorkflowSays({ id, projectId, adapter, options, compared }: Chat): void {
    const its = settings.ofChat(id, projectId).workflow?.agent;
    if (!its || !ports.change || compared) return;
    const isOther = its.adapter !== adapter;
    if (!isOther && its.model === options.model && its.effort === options.effort && !options.climbs) return;
    if (!isOther) ports.change(id, { model: its.model, effort: its.effort });
    ports.say(id, 'info', book.say()(isOther ? 'goal.agentStays' : 'goal.asWorkflow'));
  }

  /** The person gives this chat another way, and its agent hears of it at once: else it would learn only from a goal_ready that is refused. */
  async function follow(chatId: string, to: Workflow | Level): Promise<void> {
    const { projectId } = store.chats.get(chatId)!;
    const leads = () => store.goals.openOf([chatId]).find(({ leadChatId }) => leadChatId === chatId);
    const seen = leads();
    const sight = seen && await proofs.see(seen.id);
    const its = () => { const { goals, skills } = settings.ofChat(chatId, projectId); return { goals, skills, calls: settings.helpersOf(chatId, projectId).how !== 'off' }; };
    store.inOne(() => {
      const open = leads();
      const goal = open && book.get(open.id);
      const asks = goal?.question?.about;
      const about = asks?.kind === 'drop' ? asks.back.about : asks;
      // One that began while the files were looked at has to be looked at itself; a landing that stopped goes on by the way it was proven.
      if (goal?.state === 'landing' || about?.kind === 'landing' || goal?.id !== seen?.id) throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
      const [had, tools] = [settings.ofChat(chatId, projectId), its()];
      if (typeof to === 'string' ? had.level === to : isDeepStrictEqual(had.workflow, to)) return;
      settings.follow(chatId, projectId, to);
      // What this goal had to show of tests it still has to.
      if (goal && had.wants.includes('tests')) settings.askForTests(chatId, projectId);
      const { start, runOver } = store.chats.get(chatId)!;
      // The tools and skills it needs come with its next process.
      if (!isDeepStrictEqual(tools, its())) store.chats.change(chatId, { start: lookedAtAnew(start), runStale: !runOver });
      if (!goal) return;
      const way = settings.ofChat(chatId, projectId);
      proofs.follow(goal.id, had.workflow);
      if (!isDeepStrictEqual(had.workflow?.agent, way.workflow?.agent)) asItsWorkflowSays(store.chats.get(chatId)!);
      const words = () => order('workflow', { title: goal.title, wanted: [usesOf(way), proofs.wanted(goal.id, sight!).says].filter(Boolean).join(' ') });
      if (goal.state === 'ready') return sendBack(goal.id, words, false, false);
      // Stopped at its budget: only a yes to more sets its agent going again, and then goal_ready tells it.
      if (about?.kind === 'cap') return;
      mayGoOn(chatId);
      // What the way before has asked is not asked by this one.
      if (about && ['step', 'left', 'lost', 'not-ready'].includes(about.kind)) {
        book.go(goal.id, 'working');
        proofs.forgive(goal.id);
      }
      send(chatId, words());
    });
    if (seen) refusals.delete(seen.id);
  }

  return {
    /** `along`: what changes with it, all or nothing. */
    async open({ id = newId(), chatId, title, wish, target, byKey = null, cap, how }: Opening, along?: () => void): ReturnType<typeof page> {
      const chat = store.chats.get(chatId);
      if (!chat) throw new Refused('no-chat', `There is no chat ${chatId}.`);
      const { base, cutFrom, before, since } = await startOf(chat, chat);
      const { caps, landing } = settings.of(chat.projectId);
      const at = now();
      store.inOne(() => {
        // Begun again after a core that ended in the middle of it.
        if (store.goals.get(id)) return;
        along?.();
        store.goals.add({
          id, projectId: chat.projectId, leadChatId: chatId, title, wish: target ? `${wish}\n\n${target}` : wish, state: 'working', round: 1,
          question: null, capShare: cap === undefined ? caps.goal : cap, usedShare: null, land: how ? { ...landing, how } : landing, folder: chat.folder, branch: chat.branch, base, cutFrom,
          createdAt: at, changedAt: at, endedAt: null,
        });
        store.settings.set(id, 'before', before);
        store.settings.set(id, 'since', since);
        store.settings.set(id, 'byKey', byKey);
        store.goalChats.add({ goalId: id, chatId, round: 1, role: 'maker' });
        // Whoever begins one with a key says itself which agent it wants.
        if (byKey === null) asItsWorkflowSays(chat);
        climb.begin(id);
      });
      return page(id);
    },

    async prove(goalId: string, claim: Claim, fromChat: string, pictures?: ProofPicture[]) {
      const { proof, tooMuch, left } = await proofs.prove(goalId, claim, fromChat, pictures);
      refusals.delete(goalId);
      if (tooMuch) await failedTooOften(goalId, tooMuch);
      return { ...proof, left };
    },
    wantsPictures: proofs.wantsPictures,
    worked: proofs.worked,
    /** How an agent is told what is still open, for files as they are now. */
    async wanted(goalId: string): Promise<{ missing: ProofKind[]; says: string; isDone: boolean }> {
      return proofs.wanted(goalId, await proofs.see(goalId));
    },

    /** `isEasy`: its agent says that another answer later costs little. Only then, and with a recommendation, it may go on without one. Gives back when it will. */
    ask(goalId: string, { text, options, pictures, recommends, isEasy = false }: Pick<Question, 'text' | 'options' | 'pictures' | 'recommends'> & { isEasy?: boolean }, fromChat: string): number | null {
      const { projectId } = book.ofMaker(goalId, fromChat);
      const goesOnAt = isEasy && recommends !== undefined ? goesOnFrom(now(), settings.of(projectId).goOnAfter) : null;
      book.wake(goalId);
      book.ask(goalId, { text, options, ...(pictures && { pictures }), ...(recommends !== undefined && { recommends }), ...(goesOnAt !== null && { goesOnAt }), about: { kind: 'agent' } });
      time.look(goalId);
      return goesOnAt;
    },
    /** The person wants to answer this one, however long that takes. */
    wait(goalId: string, questionId: string): void {
      book.stillAsks(goalId, questionId);
      time.hold(goalId);
    },
    /** Its agent was told that it goes on at once with more effort. */
    climbsNow: climb.isDue,
    landsNow: proofs.landsNow,
    passed: proofs.passed,
    isOwn: proofs.isOwn,
    follow,
    /** The way the goals of this chat take. */
    wayOf(chatId: string): { level: Level; workflow: Workflow | null } | null {
      const chat = store.chats.get(chatId);
      if (!chat) return null;
      const { level, workflow } = settings.ofChat(chatId, chat.projectId);
      return { level, workflow };
    },
    isDecided: (goalId: string, questionId: string): boolean => decidedIn(store, goalId).some(({ id }) => id === questionId),
    decideAnew,
    slept: time.slept,

    /** `asks`: all before a question of the workflow is shown, and the person has that before them now. */
    async ready(goalId: string, fromChat: string): Promise<{ ok: true } | { ok: false; missing: ProofKind[]; asks?: true }> {
      book.ofMaker(goalId, fromChat);
      book.wake(goalId);
      move(book.get(goalId).state, 'ready');
      const sight = await proofs.decide(goalId, await proofs.see(goalId));
      // While the files were looked at it may have been asked why its agent had stopped.
      book.wake(goalId);
      const { missing, says, isDone, isUnbuilt } = proofs.wanted(goalId, sight);
      if (isDone) {
        store.inOne(() => becomesReady(goalId, sight));
        ports.onReady?.(goalId);
        return { ok: true };
      }
      const next = proofs.asksNext(goalId, sight);
      if (next) {
        askStep(goalId, sight, next);
        refusals.delete(goalId);
        return { ok: false, missing, asks: true };
      }
      const times = (refusals.get(goalId) ?? 0) + 1;
      refusals.set(goalId, times);
      if (times >= patience) {
        const goesUp = store.inOne(() => {
          if (!climb.fact(goalId, { id: `ready:${book.get(goalId).round}:${climb.efforts(goalId).length}`, why: 'not-ready' })) return false;
          climb.setDue(goalId);
          return true;
        });
        refusals.delete(goalId);
        if (goesUp) return { ok: false, missing };
        const say = book.say();
        const kinds = [...(isUnbuilt ? [say('goal.kinds.built')] : []), ...missing.map((kind) => say(`goal.kinds.${kind}`))];
        const text = say('goal.notReady', { count: times, missing: kinds });
        // Perhaps nobody can be called who is to write the code, or the person has said no to it: then only they can let the goal through.
        book.ask(goalId, isUnbuilt ? { text, options: [say('goal.goOn'), say('goal.asItIs'), say('goal.giveUpMore')], about: { kind: 'left', missing, says } } : { text, options: [say('goal.goOn')], about: { kind: 'not-ready' } });
      }
      return { ok: false, missing };
    },

    /** A person's words go to the maker as they are. They only decide something where the core itself asked. */
    answer(goalId: string, text: string): Promise<void> | void {
      const goal = book.get(goalId);
      const { question } = goal;
      if (!question) throw new Refused('goal-state', 'This goal asks nothing any more.');
      const { about, options } = question;
      const isYes = text === options[0];
      if (about.kind === 'step' && isYes) return agreedTo(goalId, question.id, about.stepId);
      if (about.kind === 'left' && text === options[1]) return showAsItIs(goalId);
      if (about.kind === 'left' && text === options[2]) {
        const say = book.say();
        const { id: _, ...back } = question;
        return askInstead(goalId, { text: say('goal.giveUpAsk'), options: [say('goal.giveUp'), say('goal.keep')], about: { kind: 'drop', back } });
      }
      if (about.kind === 'drop' && isYes) return drop(goalId);
      if (about.kind === 'drop' && text === options[1]) return askInstead(goalId, about.back);
      if (about.kind !== 'cap' || isYes) mayGoOn(goal.leadChatId);
      if (about.kind === 'cap') {
        if (isYes) caps.raise(goal, about.of, about.next);
        return;
      }
      store.inOne(() => {
        book.go(goalId, 'working');
        // Its agent works on, so what stopped the landing is not so any more.
        if (about.kind === 'landing') store.settings.set(goalId, 'stuck', null);
        // Also in words of their own they say how it goes on.
        if (about.kind === 'left' || about.kind === 'drop') proofs.forgive(goalId);
        if (about.kind === 'left' && isYes) {
          return send(goal.leadChatId, order('goOn', { title: goal.title, wanted: about.says ?? stillWanted(about.missing, settings.ofChat(goal.leadChatId, goal.projectId)) }));
        }
        if (about.kind === 'step') return send(goal.leadChatId, order('stepNo', { question: question.text, answer: text }));
        if (about.kind !== 'command') return send(goal.leadChatId, text, isTheirs(goalId));
        const { command, tests, once } = about;
        if (tests && isYes) {
          settings.change(goal.projectId, { tests });
          return send(goal.leadChatId, order('agreed', { command: tests }));
        }
        // The last one is the no, and before it stands the yes to this command alone.
        const isAgreed = text === options.at(-2);
        if (isAgreed && once) store.settings.set(goalId, allowedOnce, command);
        else if (isAgreed) proofs.agree(goal.projectId, command);
        send(goal.leadChatId, isAgreed ? order('agreed', { command }) : text === options.at(-1) ? order('refused', { command }) : order('refusedWith', { command, answer: text }));
      });
    },

    /**
     * What the person writes in the chat answers what its agent asked. What the core asked, such as whether a command may run, takes a press on the card.
     * With a question of the workflow it is no yes: they talk about it first, and it is asked again.
     */
    written(chatId: string, at = now()): void {
      for (const { id, leadChatId } of store.goals.openOf([chatId])) {
        const { question, changedAt } = book.get(id);
        const about = question?.about;
        // What was written before it was asked, and goes only now, is no answer.
        if (leadChatId !== chatId || changedAt > at || !(about?.kind === 'agent' || about?.kind === 'step' || isTooOften(about))) continue;
        store.inOne(() => {
          if (isTooOften(about)) proofs.forgive(id);
          book.go(id, 'working');
        });
      }
    },
    /** Whether the person was asked how to go on, because a check of the workflow has failed too often. */
    wasTooOften: (goalId: string): boolean => isTooOften(book.get(goalId).question?.about),

    sendBack,

    again,
    /** The files of an open goal that are different now; null: nobody can tell. */
    filesChanged: async (goalId: string): Promise<Goal['files'] | null> => leftIn(await sightOf(store, book.get(goalId))),
    nothing,
    /**
     * Its agent says that the person is content. Ends it without a landing. What speaks against that is told once, and then it is for the agent to
     * judge, as is whether the words mean yes: open files may be the work of another chat.
     */
    async end(goalId: string, fromChat: string): Promise<End> {
      const { id, round, changedAt } = book.ofMaker(goalId, fromChat);
      // One that is done could land again, but it cannot end again.
      const insist = () => { if (book.get(goalId).state !== 'ready' && !wasReady(goalId)) throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.'); };
      insist();
      const shownAt = store.proofs.ofGoal(goalId).filter((proof) => proof.round === round).at(-1)?.at ?? changedAt;
      // The person has pressed to land it: that goes first.
      const isPressed = () => commitsFirst(store, { id, round }) || Object.keys(placeIn(store, goalId, now())).length > 0;
      if (isPressed() || !store.personSince(fromChat, shownAt)) return { ok: false, why: 'word' };
      const sight = await proofs.see(goalId);
      const left = leftIn(sight);
      // Each time it becomes ready, or falls back from that, it is told anew.
      const wasTold = store.settings.get(goalId, 'toldOpen') === book.get(goalId).changedAt;
      if (!wasTold) {
        const told = <T extends End>(end: T): T => { store.settings.set(goalId, 'toldOpen', book.get(goalId).changedAt); return end; };
        if (left === null) return told({ ok: false, why: 'blind' });
        const { missing } = proofs.wanted(goalId, sight);
        if (missing.length > 0) return told({ ok: false, why: 'missing', missing });
        const out = await stillOut(store, book.get(goalId), left);
        if (out.length > 0) return told({ ok: false, why: 'out', out });
      }
      store.inOne(() => {
        // The person may have pressed while the files were looked at.
        book.stillIn(goalId, round);
        insist();
        if (isPressed()) throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
        nothing(goalId, left ?? []);
        if (wasTold) store.settings.set(goalId, 'asIs', true);
        ports.say(fromChat, 'info', book.say()('goal.agreedEnd'), endLine(store, fromChat, goalId, round));
      });
      return { ok: true };
    },
    wasReady,
    /** Its files for `endAsIs`. Looked at without a word of it; where the folder is gone there are none. */
    filesNow: async (goalId: string): Promise<Goal['files']> => (await sightOf(store, book.get(goalId)).then(leftIn, () => null)) ?? [],
    /** The person ends it as it is: nothing is committed, merged or taken away, whatever is open. */
    endAsIs(goalId: string, files: Goal['files']): void {
      store.inOne(() => {
        const { state, round, leadChatId } = book.get(goalId);
        if (state === 'landing' || state === 'done' || state === 'dropped') throw new Refused('goal-state', 'The goal has moved on meanwhile, so this cannot be done any more.');
        if (state === 'needs-you') book.go(goalId, 'working');
        nothing(goalId, files);
        store.settings.set(goalId, 'asIs', true);
        store.settings.set(goalId, 'stuck', null);
        ports.say(leadChatId, 'info', book.say()('goal.youEnded'), endLine(store, leadChatId, goalId, round));
      });
      proofs.stop(goalId);
      refusals.delete(goalId);
    },
    /** What these chats used since then. */
    spentBy(chatIds: Set<string>, since: number): { share: number | null; tokens: number } {
      const { share, tokens } = caps.spentBy(chatIds, since);
      return { share, tokens };
    },

    drop,
    stoppedShort,
    /** The one card before it begins. */
    beginning,

    get: book.get,
    stillAsks: book.stillAsks,
    stillIn: book.stillIn,
    /** One that is done lands again. When it ended first is kept: what its chat did since is not its work. */
    landing(goalId: string): void {
      const { endedAt } = book.get(goalId);
      store.inOne(() => {
        book.go(goalId, 'landing');
        if (endedAt !== null) store.settings.set(goalId, 'endedFirst', endedAt);
      });
    },
    done,
    /** The landing cannot go on without somebody. */
    stuck: (goalId: string, { text, options, why }: Pick<Question, 'text' | 'options'> & { why: Stuck }) =>
      book.ask(goalId, { text, options, about: { kind: 'landing', why } }),
    /** After a landing that was stuck: the maker gets these words and works on. */
    mend(goalId: string, words: string): void {
      store.inOne(() => {
        store.settings.set(goalId, 'endedFirst', null);
        store.settings.set(goalId, 'stuck', null);
        book.go(goalId, 'working');
        send(book.get(goalId).leadChatId, words);
      });
    },
    /** The person's words, for the chat that makes it. */
    tellMaker: (goalId: string, text: string): void => send(book.get(goalId).leadChatId, text, isTheirs(goalId)),
    mayGoOn,
    /** After a landing that was stuck: it is as it was before the press, but with files nobody has proven it is not ready. The drawing leads there over `working`. */
    asBefore(goalId: string, isProven: boolean): void {
      const wasDone = store.settings.get(goalId, 'endedFirst') !== null;
      store.inOne(() => {
        book.go(goalId, 'working');
        if (!wasDone && !isProven) store.settings.set(goalId, 'stuck', null);
        if (!wasDone && !isProven) return store.settings.set(goalId, 'reminded', { round: book.get(goalId).round, isSent: false } satisfies Reminded);
        book.go(goalId, 'ready');
        if (!wasDone) return;
        book.go(goalId, 'landing');
        done(goalId);
      });
    },

    /** Another chat begins to read or try what was made. */
    join(goalId: string, chatId: string, role: Exclude<GoalChat['role'], 'maker'>): void {
      const { round } = book.get(goalId);
      const its = store.goalChats.ofGoal(goalId).filter((one) => one.chatId === chatId);
      if (its.some((one) => one.role === 'maker')) throw new Refused('proof-own', 'Who made the change cannot check it.');
      if (!its.some((one) => one.round === round)) store.goalChats.add({ goalId, chatId, round, role });
    },

    /** To be called with every event of a chat, after it is in the rows. What an agent says is not looked at. */
    async heard(chatId: string, event: AgentEvent): Promise<void> {
      if (event.type === 'limits') {
        const { adapter, options } = store.chats.get(chatId)!;
        store.planReadings.add(payerOf(adapter, options.account), event.limits, now());
      }
      if (event.type === 'limits' || event.type === 'used' || event.type === 'turn-over') caps.look(chatId);
      if (event.type === 'turn-began') for (const { id, leadChatId } of store.goals.openOf([chatId])) if (leadChatId === chatId) { book.wake(id); climb.takeDue(id); }
      if (event.type !== 'turn-over') return;
      beginning.turnOver(chatId);
      for (const { id, leadChatId } of store.goals.openOf(store.chats.lineage(chatId))) {
        const say = book.say();
        const { state, endedAt } = book.get(id);
        // Tried again later, another turn may be at work already.
        if (event.how === 'lost' && leadChatId === chatId && state === 'working' && !store.chats.get(chatId)!.turnId)
          book.ask(id, { text: say('goal.lost'), options: [say('goal.goOn')], about: { kind: 'lost' } });
        if (endedAt === null) await proofs.see(id);
      }
    },

    /** Those of `ids`, or all; the last changed first. */
    lines: (ids?: string[]): GoalLine[] =>
      (store.goals.list() as GoalNow[]).filter(({ id }) => !ids || ids.includes(id)).map(line),
    see,
    /** The same of one that is over, whose folder is still its own. */
    seeOver: (goalId: string): Promise<Sight> => sightOf(store, book.get(goalId)),
    /** In a folder it shares with others: the files it was ready with. Empty: all there is its, or it is not known. */
    ownFiles(goalId: string): string[] {
      const { state, branch } = book.get(goalId);
      return state === 'ready' && branch === null ? ((store.settings.get(goalId, 'files') ?? []) as Goal['files']).map(({ path }) => path) : [];
    },
    ruleOf,
    changed: proofs.changed,
    standsAs: proofs.standsAs,
    page,
    /** The difference of one file: as the folder is now, and after the end as it landed, for then the folder belongs to other work. */
    async difference(goalId: string, file: string): Promise<Pick<FileDiff, 'hunks' | 'left' | 'binary'>> {
      const goal = book.get(goalId);
      const landed = goal.endedAt === null ? null : broughtBy(store, goal).find(({ round }) => round === goal.round);
      if (landed === undefined) throw new Refused('goal-over', 'This goal is over. Its changes stand in the history of the project.');
      const spot = await spotOf(landed ? store.projects.list().find(({ id }) => id === goal.projectId)!.path : goal.folder);
      if (!spot) throw new Refused('no-git', 'Without Git nobody can say what is different.');
      const between = landed ? { from: await groundOf(spot.top, landed.base, landed.commit), to: landed.commit } : { from: (await groundOfGoal(goal)) ?? (await emptyTree(spot.top)), to: null };
      // Two when it became another kind of thing, such as a link.
      const parts = await readDiff(spot.top, { path: file }, between);
      return { hunks: parts.flatMap(({ hunks }) => hunks), left: parts.reduce((sum, { left }) => sum + left, 0), binary: parts.some(({ binary }) => binary) };
    },
    /** The level a chat began with, and what it may use of the week. */
    ofChat(chatId: string): { level: Level; workflow?: string; /** Who works on its goals by the word of that. */ agent?: StepAgent; used: number | null; cap: number | null; paid?: number | null } | null {
      const chat = store.chats.get(chatId);
      const way = chat && settings.ofChat(chatId, chat.projectId);
      return chat && { level: way!.level, ...(way!.workflow && { workflow: way!.workflow.name, ...(way!.workflow.agent && { agent: way!.workflow.agent }) }), ...caps.ofChat(chat) };
    },
    /** What is left of the caps of a goal, and what this chat has used since it began; a share of the week each, 0 where nobody can tell. */
    left: (goalId: string): number => caps.left(book.get(goalId)),
    usedBy: (chatId: string): number => caps.spentBy(new Set([chatId]), store.chats.get(chatId)!.createdAt).share ?? 0,
    /** `tokens` counts what no meter covers; `share` is null when there is no meter at all. */
    spentOn(goalId: string): { share: number | null; tokens: number } {
      const { share, tokens } = caps.ofGoal(book.get(goalId));
      return { share, tokens };
    },
    /** Resolves when nothing a check started is left. */
    async close(): Promise<void> {
      beginning.close();
      time.close();
      await Promise.all([proofs.close(), holds?.close()]);
    },
    /** After a start: the cards that are still open, and what was being tried of goals that are ready. */
    async begin(): Promise<void> {
      beginning.resume();
      time.begin();
      await holds?.begin();
    },
  };
}
