import type { Fence } from '../../protocol/commands.ts';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

import type { Committer, Goal } from '../../protocol/goals.ts';
import { LandedSchema } from '../../protocol/landing.ts';
import { orderOf } from '../../protocol/landing-order.ts';
import { order } from '../../protocol/orders.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { within } from '../files/places.ts';
import { leftOut } from '../git/commit.ts';
import { ignoredIn, weigh, type Weighed } from '../git/ignored.ts';
import { changes, checkoutOf, commitOf, count } from '../git/look.ts';
import { mayCredit } from '../git/credits.ts';
import { groundOf, keepLanded } from '../git/landed.ts';
import { Stop, type Stuck } from '../git/stuck.ts';
import { lacks } from '../git/merge.ts';
import { takeBack, type Backing } from '../git/take-back.ts';
import { worktrees, type Made } from '../git/worktree.ts';
import { folderIsNew } from '../chats/new-folder.ts';
import type { Settings } from '../settings.ts';
import { isUnwritten, type Retry } from '../retry.ts';
import type { Clock } from '../chats/clock.ts';
import { leftFolder, noSession } from '../store/chats.ts';
import { refuse } from '../chats/refuse.ts';
import type { Store } from '../store/open.ts';
import { wordsIn } from '../words/words.ts';
import { agentCommitsOn, openOf, type AgentCommitsPorts, type Asked, type Press } from './agent-commits.ts';
import { layIn, onceMore, takenOf, whereOf } from './back.ts';
import type { GoalNow } from './book.ts';
import { checkLimit, runCheck } from './check-run.ts';
import { allowedOnce, mayRun } from './proofs.ts';
import type { Goals } from './goals.ts';
import { land, resumeLanding, routeOf, sentence, stuckOf, type Landed, type LandingGoal, type LandingTools, type Note, type Result, type Route } from './land.ts';
import { type Brought, broughtBy, endLine, handsIn } from './landed.ts';
import { landingWords, someOf } from './landing-words.ts';
import { judgeOf } from './judge.ts';
import { lineUp, type Entry } from './line-up.ts';
import type { Sight } from './sight.ts';
import { move, Refused } from './states.ts';
import { branchOf, filesIn, topOf } from './tree.ts';
import { plainTests } from './test-commands.ts';

export interface LandingPorts {
  store: Store;
  settings: Settings;
  goals: Goals;
  environment(of: { project: string; folder: string }): NodeJS.ProcessEnv;
  /** The fence of this chat, around this folder; undefined: it has none. */
  fence?(chatId: string, folder: string): Fence | undefined;
  language(): string;
  clock: Clock;
  /** Works while the agents of these chats are gone: their processes would keep the folder, and write into it. Those of `held` stay, and only wait. */
  without(chatIds: string[], held: string[], work: () => Promise<void>): Promise<void>;
  /** A turn runs in this chat, or is about to. */
  isBusy(chatId: string): boolean;
  /** This folder was made or chosen by hand: it stays when what is in it has landed. */
  isKept?(folder: string): boolean;
  say(chatId: string, level: 'info' | 'warning', text: string, itemId?: string): void;
  /** A folder of its own for a new round, cut from this commit. */
  makeFolder(projectId: string, title: string, base: string): Promise<Pick<Made, 'folder' | 'branch'>>;
  /** One has landed that nobody pressed. */
  onAlone?(): void;
  send: AgentCommitsPorts['send'];
  unsend: AgentCommitsPorts['unsend'];
  nameOf: AgentCommitsPorts['nameOf'];
  /** This agent hears what the app says, and may run a command. */
  canCommit(chatId: string): Promise<boolean>;
  retry: Retry;
}

export type Landings = ReturnType<typeof landingsOn>;

/** So long the person has to say no. */
const aMinute = 60_000;

/** The setting of a goal with the name of the key that was taken back while it landed. */
const calledOff = 'calledOff';

/** So many files a page is told by name. */
const mostNamed = 200;

/** For a core that ends: whatever still waits for this never goes on, and the next core takes the landing up from its last note. */
const never = () => new Promise<never>(() => {});

/** Lands goals when a person says so, and goes on with what a core that ended had begun. */
export function landingsOn({ store, settings, goals, fence, environment, language, clock, without, isBusy, isKept, say: tellIn, makeFolder, onAlone = () => {}, send, unsend, nameOf, canCommit, retry }: LandingPorts) {
  const { now } = clock;
  const line = lineUp(store, now);
  const judge = judgeOf({ store, settings, goals, now });
  /** Branches that something is landing into, or is taken back in. */
  const running = new Set<string>();
  const closing = new AbortController();
  const say = () => wordsIn(language());
  const words = () => landingWords(say());
  const weights = new Map<string, { at: number | undefined; its: Promise<Weighed> }>();

  /** The files of others that the person said to take along. */
  const alsoOf = (goalId: string) => (store.settings.get(goalId, 'also') ?? []) as string[];

  /** Files in commits of others that a push would take along and that the person has said nothing of. */
  const goingAlong = (goal: GoalNow, { apart }: Sight, also: string[]) =>
    goal.land.how === 'commit' || (goal.land.how === 'merge' && !goal.land.into) ? [] : apart.filter(({ committed, path }) => committed && !also.includes(path)).map(({ path }) => path);

  /** Without a sight it is only good to say where it would go. */
  function asLanding({ id, projectId, title, branch, base, cutFrom }: GoalNow, top: string, sight?: Sight): LandingGoal {
    const isShared = branch !== null && store.goals.list().some((other) => other.id !== id && other.endedAt === null && other.branch === branch) || isKept?.(top) === true;
    const goal = { id, title, folder: top, branch, base, from: cutFrom, credits: mayCredit(store.settings, projectId), isShared };
    if (!sight) return { ...goal, files: [] };
    const also = alsoOf(id);
    const stays = sight.apart.filter(({ path }) => !also.includes(path));
    const files = [...new Set([...sight.own.map(({ path }) => path), ...also, ...sight.written])].filter((file) => !stays.some(({ path }) => path === file));
    // What another chat did needs no word: it is with that chat.
    return { ...goal, files, notTaken: stays.filter(({ mine, by, committed }) => !committed && (mine || by.length === 0)).map(({ path }) => path) };
  }

  /** The project's test command; without one, the plain one of its files where the agent could run it unasked; else the ones that proved the goal. */
  function shownBy(goal: GoalNow) {
    const green = store.proofs.ofGoal(goal.id).filter(({ kind, ok, command }) => kind === 'tests' && ok && command);
    // What a workflow names itself runs again beside these (`passed`).
    return green.findLast(({ command }) => !goals.isOwn(goal, command!)) ?? green.at(-1);
  }
  function testsOf(goal: GoalNow): string | null {
    const { tests } = settings.of(goal.projectId);
    const proven = shownBy(goal)?.command;
    if (tests !== null || !proven) return tests;
    const all = plainTests(goal.folder);
    const { adapter, options: { permission } } = store.chats.get(goal.leadChatId)!;
    const agreed = (store.settings.get(goal.projectId, 'agreedCommands') ?? []) as string[];
    return all !== null && (permission === 'fenced' || mayRun(all, { adapter, permission, tests, agreed })) ? all : proven;
  }

  /** What an agent has named does not run against a rule. One that wants to be asked was, if it is older than the proof. */
  function heedRule(goal: GoalNow, command: string): void {
    const rule = goals.ruleOf(goal, command);
    if (!rule || (rule.how === 'ask' && rule.at < shownBy(goal)!.at && command === shownBy(goal)!.command)) return;
    if (rule.how === 'ask' && store.settings.get(goal.id, allowedOnce) === command) return store.settings.set(goal.id, allowedOnce, null);
    throw new Stop({ kind: 'rule', how: rule.how, rule: rule.text, command });
  }

  async function run({ projectId }: GoalNow, command: string, folder: string, fence?: Fence): Promise<{ ok: boolean; said: string }> {
    const { exitCode, stopped, tail } = await runCheck(command, { folder, environment: environment({ project: projectId, folder }), limit: 3 * checkLimit, signal: closing.signal, fence });
    return stopped === 'dropped' ? never() : { ok: exitCode === 0, said: tail };
  }

  function toolsFor(goal: GoalNow): LandingTools {
    const tests = testsOf(goal);
    const others = goals.passed(goal.id).filter((command) => command !== tests);
    const branch = line.of(goal.id)!.branch;
    return {
      async note(note) {
        if (closing.signal.aborted) return never();
        store.inOne(() => {
          store.settings.set(goal.id, 'landing', note);
          // So that whoever looks sees the step.
          store.goals.change(goal.id, { changedAt: now() });
        });
      },
      async proven() {
        const sight = (await goals.see(goal.id))!;
        // One that is gone is said by whoever wants to commit there.
        const changed = sight.isBlind ? (existsSync(goal.folder) ? [''] : []) : goals.changed(goal.id, sight, alsoOf(goal.id));
        // Somebody may have committed here since the press.
        const files = [...new Set([...changed, ...goingAlong(goal, sight, alsoOf(goal.id))])];
        if (files.length > 0) throw new Stop({ kind: 'unproven', files });
        return { tree: goal.branch && !sight.isBlind ? sight.tree : null, ids: Object.fromEntries([...sight.own, ...sight.apart].map(({ path, id }) => [path, id])) };
      },
      stillWanted() {
        const key = store.settings.get(goal.id, calledOff) as string | null;
        if (key !== null) throw new Stop({ kind: 'key', key });
      },
      mustRest(folders) {
        const own = ownOf(goal);
        const others = store.chats.lines().filter(({ id, folder }) => !own.has(id) && folders.includes(checkoutOf(folder) ?? ''));
        const beside = besideWork(others.filter(isAtWork), goal.id);
        if (beside) throw new Stop(beside);
      },
      // The person has written the project's own command, and pressed; one the agent has named runs where its proof ran.
      // Where the proof ran: the top of the checkout may be further up.
      test: tests === null ? null : async () => {
        heedRule(goal, tests);
        // What the person wrote into a workflow holds for what was merged in as well, each command by itself.
        for (const command of others) {
          const ran = await run(goal, command, goal.folder, fence?.(goal.leadChatId, goal.folder));
          if (!ran.ok) return ran;
        }
        return run(goal, tests, goal.folder, tests === settings.of(goal.projectId).tests ? undefined : fence?.(goal.leadChatId, goal.folder));
      },
      later(command, folder) {
        const isLater = line.waiting(branch).some((one) => one.does === 'land' && (one.land ?? store.goals.get(one.goalId)?.land)?.after === command);
        if (isLater) line.owe(branch, { goalId: goal.id, command, folder });
        return isLater;
      },
      run(command, folder) {
        line.owe(branch, null);
        return run(goal, command, folder);
      },
    };
  }

  /** The person's own words, else what was asked for. */
  const messageOf = ({ id, title, wish }: GoalNow): string => (store.settings.get(id, 'message') as string | null) ?? `${title}\n\n${wish}`.trim();

  async function carryOut(goal: GoalNow): Promise<void> {
    const note = store.settings.get(goal.id, 'landing') as Note | null;
    const top = await topOf(goal.folder);
    if (!note && top === null && existsSync(goal.folder)) return finish(goal, null);
    const large = (store.settings.get(goal.id, 'large') ?? []) as string[];
    const result = note
      ? await resumeLanding([note], toolsFor(goal))
      : await land(asLanding(goal, top ?? goal.folder, (await goals.see(goal.id))!), { landing: goal.land, message: messageOf(goal), large, bring: store.settings.get(goal.id, 'bring') === true }, toolsFor(goal));
    // Where a rule or the end of a key stood before the tests, nothing says that they are red: the next landing runs them.
    if (result.state === 'stuck' && result.commit && !mends(result) && (result.kind === 'rule' || result.kind === 'key' || (result.at !== 'merge' && result.at !== 'test'))) await keepProven(goal);
    const brought = result.state === 'landed' && result.commits > 0 ? await whatLanded(goal, top ?? goal.folder, result).catch((error) => (console.error(`What goal ${goal.id} brought could not be noted:`, error), null)) : null;
    finish(goal, result, brought);
  }

  /** The files that differ by the goal alone, whatever its landing merged in, with its commit kept for whoever looks later. */
  async function whatLanded(goal: GoalNow, top: string, { commit }: Landed): Promise<{ files: Goal['files']; brought: Brought }> {
    // Its own folder may be gone by now.
    const repository = (await topOf(store.projects.list().find(({ id }) => id === goal.projectId)!.path))!;
    await keepLanded(repository, goal.leadChatId, `${goal.id}-${goal.round}`, commit);
    const all = await filesIn(repository, await groundOf(repository, goal.base, commit), commit);
    const pressed = new Set(((store.settings.get(goal.id, 'files') ?? []) as Goal['files']).map((file) => file.path));
    // In the project's folder there may be commits of the person in between.
    const files = all.filter((file) => goal.branch !== null || pressed.has(file.path)).map(({ path, added, removed }) => ({ path, added, removed }));
    return { files, brought: { round: goal.round, base: goal.base, commit, at: now(), folder: goal.branch === null ? null : goal.folder, by: handsIn(store, goal, top, files.map((file) => file.path)) } };
  }

  /** What the landing merged in and tested before it was stuck is as good as proven, so that it can be tried again. */
  async function keepProven(goal: GoalNow): Promise<void> {
    const top = await topOf(goal.folder);
    if (top === null) return;
    const sight = (await goals.see(goal.id))!;
    const open = new Set((await changes(top)).map(({ path }) => path));
    if (goal.branch ? open.size === 0 : !sight.own.some(({ path }) => open.has(path))) goals.standsAs(goal.id, sight);
  }

  /** `null`: there is no Git, so there was nothing to land. */
  function finish(goal: GoalNow, result: Result | null, its: Awaited<ReturnType<typeof whatLanded>> | null = null): void {
    const isAlone = store.settings.get(goal.id, 'alone') === true;
    const key = store.settings.get(goal.id, calledOff) as string | null;
    store.inOne(() => {
      line.done(goal.id);
      store.settings.set(goal.id, calledOff, null);
      if (result?.state === 'stuck') {
        // What is noted ends in this answer: the next press begins anew.
        store.settings.set(goal.id, 'landing', null);
        ask(goal, result);
        return isAlone ? mendAlone(goal, result) : undefined;
      }
      if (its) {
        if (isAlone) its.brought.alone = true;
        store.settings.set(goal.id, 'files', its.files);
        store.settings.set(goal.id, 'brought', [...broughtBy(store, goals.get(goal.id)).filter(({ round }) => round !== goal.round), its.brought]);
      }
      goals.done(goal.id);
      // The next round has a commit of its own.
      store.settings.set(goal.id, 'message', null);
      // Without what only the landing itself needs of it.
      store.settings.set(goal.id, 'landed', result && LandedSchema.parse(result));
      tell(goal, result);
      if (key !== null) tellIn(goal.leadChatId, 'warning', say()('landing.keyLate', { key }));
      if (isAlone) {
        store.settings.set(goal.id, 'landedAlone', true);
        tellIn(goal.leadChatId, 'info', say()('landing.byItself'));
      }
      if (result?.worktree?.state === 'gone') moveOut(goal);
    });
    if (isAlone && result?.state === 'landed') onAlone();
  }

  /** Nobody pressed, so nobody waits for the question: its maker gets to work at once, but once for each goal, and only within what it may use. */
  function mendAlone(goal: GoalNow, { kind, ...rest }: Result & { state: 'stuck' }): void {
    const why = { kind, ...rest } as Stuck;
    if ((why.kind !== 'conflict' && why.kind !== 'tests') || store.settings.get(goal.id, 'mendedAlone')) return;
    // With a cap that nobody can measure the person decides.
    if (goal.capShare !== null && goals.spentOn(goal.id).share === null) return;
    if (goals.left(goal.id) <= 0) return;
    try {
      goals.mayGoOn(goal.leadChatId);
    } catch {
      return;
    }
    store.settings.set(goal.id, 'mendedAlone', true);
    goals.mend(goal.id, orderFor(why, goal));
  }

  const inWords = (goal: GoalNow, why: Stuck) => (store.settings.get(goal.id, 'stuckBack') ? words().notBack : words().stuck)(why, goal.land.into ?? goal.cutFrom ?? '');

  function ask(goal: GoalNow, result: Result & { state: 'stuck' }): void {
    const { state, at, commit, ...why } = result;
    const yes = say()(mends(why) ? 'landing.agent' : why.kind === 'working' ? 'landing.anyway' : why.kind === 'dirty' && why.why === 'large' ? 'landing.commitThem' : why.kind === 'rule' && why.how === 'ask' ? 'landing.runIt' : 'landing.again');
    goals.stuck(goal.id, { text: inWords(goal, why), options: [yes, say()('landing.later')], why });
    store.settings.set(goal.id, 'stuck', why);
  }

  function tell(goal: GoalNow, result: Landed | null): void {
    const its = words();
    const line = endLine(store, goal.leadChatId, goal.id, goal.round);
    if (!result) return tellIn(goal.leadChatId, 'info', say()('landing.noGit'), line);
    const { after, worktree } = result;
    tellIn(goal.leadChatId, 'info', its.landed(result), line);
    if (worktree?.state === 'gone' && (worktree.again?.length || worktree.brought?.length)) tellIn(goal.leadChatId, 'info', its.went(worktree));
    if (after) tellIn(goal.leadChatId, after.state === 'ok' ? 'info' : 'warning', its.after(after, goal.land.after ?? ''));
    if (worktree?.state !== 'kept') return;
    const { loss, said } = worktree;
    const why = loss ? [...loss.files, ...loss.commits.map(({ title }) => title), ...loss.repositories, ...loss.running.map(({ name }) => name), loss.busy ? its.half(loss.busy) : ''].filter(Boolean) : [said];
    tellIn(goal.leadChatId, 'warning', its.kept(goal.folder, why));
  }

  /** Its chats can go on, in the project's own folder. A session belongs to the folder it was begun in, so the agent begins anew with what was said. */
  function moveOut(goal: GoalNow): void {
    const project = store.projects.list().find(({ id }) => id === goal.projectId)!;
    // The goal may have been made in a folder of the worktree. All of that is gone, and nobody can be asked any more where it began.
    let top = goal.folder;
    while (!existsSync(path.dirname(top))) top = path.dirname(top);
    const there = store.chats.lines().filter(({ id, folder }) => id === goal.leadChatId || within(top, folder) !== null);
    for (const { id } of there) {
      store.settings.set(id, leftFolder, true);
      store.chats.change(id, { folder: project.path, branch: null, cutFrom: null, ...noSession });
    }
  }

  const ownOf = (goal: GoalNow) => new Set(store.chats.family(store.goalChats.ofGoal(goal.id).map(({ chatId }) => chatId)));
  const isAtWork = ({ id, background }: ChatLine) => isBusy(id) || background.length > 0;

  /** Who is where the goal was made, by what the landing may do with them. */
  function chatsBeside(goal: GoalNow) {
    const own = ownOf(goal);
    const checkout = checkoutOf(goal.folder);
    const lines = store.chats.lines();
    const near = new Set(checkout ? [...new Set(lines.map(({ folder }) => folder))].filter((folder) => checkoutOf(folder) === checkout) : [goal.folder]);
    const all = lines.filter(({ id, folder }) => id === goal.leadChatId || near.has(folder));
    // Without Git nothing is touched, so nobody is in the way.
    const others = checkout ? all.filter(({ id }) => !own.has(id)) : [];
    const atWork = others.filter(isAtWork);
    const resting = others.filter((chat) => !atWork.includes(chat)).map(({ id }) => id);
    const mine = all.filter(({ id }) => own.has(id)).map(({ id }) => id);
    // A worktree goes in the end, and with it the folder of those that rest in it: they are taken up again elsewhere.
    return { atWork, ...(goal.branch ? { gone: [...mine, ...resting], held: [] } : { gone: mine, held: resting }) };
  }

  /** What others do in the same folder is not the goal's to end. Null: nobody works there but who the person knows of. */
  function besideWork(atWork: ChatLine[], goalId: string): Stuck | null {
    const agreed = (store.settings.get(goalId, 'beside') ?? []) as string[];
    if (atWork.every(({ id }) => agreed.includes(id))) return null;
    return { kind: 'working', chat: atWork.map(({ title }) => title).join('”, “'), ids: atWork.map(({ id }) => id) };
  }

  const agentCommits = agentCommitsOn({
    store, goals, send, unsend, nameOf,
    // A core that ends leaves it to the next one.
    isBusy: (chatId) => closing.signal.aborted || isBusy(chatId),
    notLanded({ id, leadChatId }, why) {
      if (typeof why !== 'string') store.settings.set(id, 'stuck', why);
      tellIn(leadChatId, 'warning', typeof why === 'string' ? why : words().stuck(why, ''));
    },
    async land(goalId, press, isStill) {
      const its = await look(goalId, press);
      if (!isStill()) return;
      store.inOne(() => {
        agentCommits.forget(goalId);
        its?.write();
      });
      if (its) kick(its.branch);
    },
  });
  const unlessClosed = (error: unknown): void => {
    if (!closing.signal.aborted) console.error('What an agent was to commit before a landing could not be looked at:', error);
  };
  /** Who commits when this is pressed, as the project has it. */
  const committerOf = ({ projectId }: GoalNow): Committer => settings.of(projectId).landing.commits ?? 'agent';
  /** What its agent has to commit before it can land; null: nothing, or it is not the one who does it. */
  async function forAgent(goalId: string, { commits, also = [] }: Press): Promise<Asked | null> {
    const goal = goals.get(goalId);
    if (goal.state !== 'ready' || (commits ?? committerOf(goal)) !== 'agent' || !(await canCommit(goal.leadChatId))) return null;
    const top = await topOf(goal.folder);
    const head = top && (await commitOf(top, 'HEAD'));
    if (!top || !head) return null;
    const sight = (await goals.see(goalId))!;
    const open = await openOf(goal, top, [...sight.own.map(({ path }) => path), ...also.map(({ path }) => path), ...sight.written]);
    return open.length > 0 ? { open, branch: await branchOf(top), head, sight } : null;
  }
  /** The agent has what is open in its hands: an order that waited behind other work would find other files. */
  function insistRests(goalId: string): void {
    const { leadChatId } = goals.get(goalId);
    goals.mayGoOn(leadChatId);
    if (isBusy(leadChatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
  }

  /** The branch a goal changes, which is its line: nothing else changes that meanwhile. Where it cannot be told the goal is alone in it, and its landing says why. */
  async function lineOf(goal: GoalNow): Promise<string> {
    try {
      return asLine(await routeOf(asLanding(goal, (await topOf(goal.folder)) ?? goal.folder), goal.land));
    } catch {
      return goal.id;
    }
  }
  const asLine = ({ repository, into, branch }: Pick<Route, 'repository' | 'into' | 'branch'>) => `${repository}\n${into ?? branch}`;

  /** Takes the next one of a line up, unless one is under way. What is left to do after the last one is done then. */
  function kick(branch: string): void {
    if (closing.signal.aborted || running.has(branch)) return;
    const next = line.next(branch);
    if (!next && !line.owed(branch)) return;
    running.add(branch);
    (next ? begin(next) : runOwed(branch)).then(() => {
      running.delete(branch);
      kick(branch);
    }, (error) => {
      running.delete(branch);
      console.error(`What was to land in ${branch} broke off:`, error);
    });
  }

  /** Undoes what a goal has landed. It stays done; what stopped it stands on its page. */
  async function carryBack(goalId: string): Promise<void> {
    const goal = store.goals.get(goalId) as GoalNow | null;
    if (goal?.state !== 'done') return line.done(goalId);
    type End = { commit: string | null; server: string | null; keeps?: string | null } | { why: Stuck };
    const end = (how: End) => retry(`How taking back goal ${goalId} ended could not be written down.`, () => endBack(goal, how)).then(() => {});
    let into = '';
    try {
      const its = await whereOf(store, goal);
      if (!its) return void (await end({ commit: null, server: null }));
      into = its.into;
      const begun = store.settings.get(goalId, 'backing') as Backing | null;
      const commit = await takeBack({ ...its, message: `Revert "${goal.title}"\n\nThis takes back what this goal landed with ${its.work.commit}.` }, {
        async note(note) {
          if (closing.signal.aborted) return never();
          store.settings.set(goalId, 'backing', note);
        },
        mustRest(folders) {
          const atWork = store.chats.lines().filter((chat) => folders.includes(checkoutOf(chat.folder) ?? '') && isAtWork(chat));
          if (atWork.length > 0) throw new Stop({ kind: 'working', chat: atWork.map(({ title }) => title).join('”, “') });
        },
      }, begun ?? undefined);
      if (closing.signal.aborted) return void (await never());
      await end({ commit, server: its.server && `${its.server.remote}/${its.server.branch}`, keeps: its.keeps });
    } catch (error) {
      if (closing.signal.aborted) return void (await never());
      if (!(error instanceof Stop)) console.error(`Taking back goal ${goalId} broke off:`, error);
      await end({ why: stuckOf(error) });
    }

    function endBack({ id, leadChatId }: GoalNow, how: End): void {
      store.inOne(() => {
        line.done(id);
        store.settings.set(id, 'backing', null);
        const isBack = !('why' in how);
        store.settings.set(id, 'stuck', isBack ? null : how.why);
        store.settings.set(id, 'stuckBack', isBack ? null : true);
        if (!isBack) return tellIn(leadChatId, 'warning', words().notBack(how.why, into));
        const { commit, server, keeps } = how;
        if (!commit) return tellIn(leadChatId, 'info', say()('landing.nothingBack', { into }));
        store.settings.set(id, 'landed', { ...(store.settings.get(id, 'landed') as Landed), back: { commit, at: now(), ...(keeps && { keeps }) } });
        store.settings.set(id, 'landedAlone', null);
        store.settings.set(id, 'brought', broughtBy(store, goals.get(id)).map((one) => (one.round === goals.get(id).round ? { ...one, back: true } : one)));
        const first = server ? say()('landing.tookBackPushed', { into, server }) : say()('landing.tookBack', { into });
        tellIn(leadChatId, 'info', keeps ? say()('together', { first, next: say()('landing.serverKeeps', { into, server: keeps }) }) : first);
      });
    }
  }

  /** The turn of a goal has come. False: it is not there any more, or not ready. */
  const take = ({ goalId, land, alone }: Entry): boolean => store.inOne(() => {
    const state = store.goals.get(goalId)?.state;
    if (state !== 'ready' && state !== 'landing') return line.done(goalId), false;
    line.begins(goalId);
    if (state === 'landing') return true;
    // As it was agreed to, whatever the settings of the project say by now.
    if (land) store.goals.change(goalId, { land });
    store.settings.set(goalId, 'alone', alone ?? null);
    goals.landing(goalId);
    for (const name of ['landing', 'stuck', 'stuckBack', 'beside']) store.settings.set(goalId, name, null);
    return true;
  });

  /** Held against the rule: whether it lands without a press. */
  const verdictOn = async (goalId: string) => {
    const sight = (await goals.see(goalId))!;
    if (goals.get(goalId).state !== 'ready') return null;
    const lands = await willDo(goals.get(goalId), sight);
    const verdict = lands ? await judge.now(goalId, sight, () => ignoredOf(goals.get(goalId), lands, sight)) : 'blind';
    return { verdict, seen: lands?.seen ?? '' };
  };

  /** Its minute is over. What stands in the line then: the person may have said no, or pressed. Null: it stays with them. */
  async function stillAlone({ goalId }: Entry): Promise<Entry | null> {
    const its = store.goals.get(goalId) ? await verdictOn(goalId).catch((error) => (console.error(`Whether goal ${goalId} may land by itself cannot be told:`, error), null)) : null;
    if (closing.signal.aborted) return null;
    const entry = line.of(goalId);
    if (!entry || !entry.alone || its?.verdict === true) return entry;
    line.done(goalId);
    return null;
  }

  /** A goal is ready: where its project says so, and all that the rule asks for is so, it lands in a minute. */
  async function consider(goalId: string): Promise<void> {
    try {
      const its = judge.mayLand(goalId) && !line.of(goalId) && !agentCommits.isOn(goalId) ? await verdictOn(goalId) : null;
      const press = its?.verdict === true ? await look(goalId, { seen: its.seen }) : null;
      if (closing.signal.aborted) return;
      store.inOne(() => {
        store.settings.set(goalId, 'toJudge', null);
        press?.write(now() + aMinute);
      });
      if (press) wakeAt(now() + aMinute, press.branch);
    } catch (error) {
      if (closing.signal.aborted) return;
      // It has gone on meanwhile, or nobody can say: then it waits for the person, as every other.
      if (!(error instanceof Refused)) console.error(`Whether goal ${goalId} may land by itself cannot be told:`, error);
      await retry(`That goal ${goalId} waits for the person could not be written down.`, () => store.settings.set(goalId, 'toJudge', null));
    }
  }
  const wakeAt = (at: number, branch: string) => void clock.at(at, () => kick(branch));

  /** Its first step is done before this comes back, so that a message that is written next already waits. */
  async function begin(entry: Entry): Promise<void> {
    if (entry.does === 'back') return line.begins(entry.goalId), carryBack(entry.goalId);
    if (entry.alone && !entry.began) {
      const now = await stillAlone(entry);
      if (!now) return;
      entry = now;
    }
    let isTaken = false;
    try {
      isTaken = take(entry);
    } catch (error) {
      if (!isUnwritten(error)) throw error;
      await retry(`That goal ${entry.goalId} lands now could not be written down.`, () => (isTaken = take(entry)));
    }
    if (isTaken && !closing.signal.aborted) await carry(entry.goalId);
  }

  async function carry(goalId: string): Promise<void> {
    const goal = goals.get(goalId);
    try {
      const { atWork, gone, held } = chatsBeside(goal);
      // One that was begun is ended, or it would stay half done.
      const others = store.settings.get(goalId, 'landing') ? null : besideWork(atWork, goalId);
      if (others) finish(goal, { ...others, state: 'stuck', at: 'commit', commit: null });
      else await without(gone, held, () => {
        // The end of a turn tells of its chat alone, and the first note may take a while: whoever looks would still read that it waits.
        store.goals.change(goalId, { changedAt: now() });
        return carryOut(goal);
      });
    } catch (error) {
      console.error(`The landing of goal ${goalId} broke off:`, error);
      if (closing.signal.aborted) return;
      await retry(`How the landing of goal ${goalId} ended could not be written down.`, () => finish(goal, { ...stuckOf(error), state: 'stuck', at: 'commit', commit: null }));
    }
  }

  /** The command of the project, once after the last of a line. It may be one that must not run twice. */
  async function runOwed(branch: string): Promise<void> {
    const { goalId, command, folder, began } = line.owed(branch)!;
    const goal = store.goals.get(goalId) as GoalNow | null;
    const tellOf = (after: NonNullable<Landed['after']>) => {
      if (goal) tellIn(goal.leadChatId, after.state === 'ok' ? 'info' : 'warning', words().after(after, command));
    };
    if (!goal || began) {
      line.owe(branch, null);
      return tellOf({ state: 'cut-off', said: '' });
    }
    line.owe(branch, { goalId, command, folder, began: true });
    const { ok, said } = await run(goal, command, folder).catch((error) => ({ ok: false, said: String(error) }));
    line.owe(branch, null);
    tellOf({ state: ok ? 'ok' : 'failed', said });
  }

  /** One that is worked on again, or given up, is not to land any more. */
  const deaf = store.onChange(({ goals: ids }) => {
    for (const goalId of ids) {
      const entry = line.of(goalId);
      const state = store.goals.get(goalId)?.state;
      if (entry?.does === 'land' && !entry.began && state !== 'ready' && state !== 'landing') line.done(goalId);
    }
  });

  /** What a press would do, for over the button; null when there is nothing to press, or it cannot be known now. */
  async function willDo(goal: GoalNow, sight: Sight | null): Promise<Goal['lands']> {
    if (!sight) return goal.state === 'done' ? wouldBring(goal) : null;
    try {
      const top = (await topOf(goal.folder)) ?? goal.folder;
      const its = sentence(await routeOf(asLanding(goal, top), goal.land));
      const seen = createHash('sha256').update(JSON.stringify([goal.round, its, sight.own.map(({ path, id }) => [path, id])])).digest('hex');
      // On a branch of its own there may be commits that take each other back.
      const isNothing = !sight.isBlind && sight.own.length === 0 && (goal.branch === null || (await count(top, 'HEAD', ...(goal.base ? ['--not', goal.base] : []))) === 0);
      const files = sight.isBlind || isNothing || goal.state !== 'ready' ? 0 : (await openOf(goal, top, asLanding(goal, top, sight).files)).length;
      const agent = files > 0 && (await canCommit(goal.leadChatId));
      const commits = files > 0 && { commits: { files, by: agent ? committerOf(goal) : 'app', agent, then: words().willDo(its, true) } };
      return { ...its, text: words().willDo(its), seen, ...(isNothing && { nothing: words().endsOnly(sight.stayed) }), ...commits };
    } catch (error) {
      // Its folder may just have gone with the landing.
      if (!(error instanceof Stop) && existsSync(goal.folder)) console.error(`It cannot be told where goal ${goal.id} would land:`, error);
      return null;
    }
  }

  /** So begins the `seen` of what a goal that is done would still do, so that an old press on the button it ended by is not taken for one on this. */
  const bringing = 'bring ';
  /** By the road of every landing, but into the branch it came from and no further. */
  const homeward = (goal: GoalNow): GoalNow => ({ ...goal, land: { ...goal.land, how: 'merge', into: null } });

  /** A goal that ended by a commit on its own branch: what would bring its code to the branch it came from, as long as that lacks something of it. */
  async function wouldBring(goal: GoalNow): Promise<Goal['lands']> {
    if (goal.branch === null || goal.cutFrom === null || (store.settings.get(goal.id, 'landed') as Landed | null)?.how !== 'commit' || !existsSync(goal.folder)) return null;
    const lands = await willDo(homeward(goal), await goals.seeOver(goal.id));
    if (!lands?.key.startsWith('land.merge') || !(await lacks(goal.folder, goal.cutFrom, goal.branch))) return null;
    const its = words();
    return { ...lands, text: its.notYet(goal.branch, goal.cutFrom, lands.text), seen: bringing + lands.seen };
  }

  /** What Git ignores in a worktree that would go. The same folder is not weighed anew for every look. */
  async function ignoredOf(goal: GoalNow, lands: Goal['lands'], sight: Sight): Promise<Goal['ignored']> {
    if (goal.branch === null || !lands?.key.startsWith('land.merge') || asLanding(goal, '').isShared) return null;
    const top = await topOf(goal.folder);
    const [main] = top === null ? [] : await worktrees(top);
    if (top === null || !main) return null;
    const { files: found, again } = await ignoredIn(top, main.folder);
    // What an agent wrote by hand into such a folder no tool makes again.
    const byHand = await leftOut(top, sight.written.filter((file) => again.some((name) => file === name || file.startsWith(`${name}/`))));
    const files = [...found, ...byHand];
    const weighed = await Promise.all(again.map((name) => {
      const place = path.join(top, name);
      const at = lstatSync(place, { throwIfNoEntry: false })?.mtimeMs;
      const known = weights.get(place);
      if (known && known.at === at) return known.its;
      const its = weigh(top, [name]).then(([one]) => one!);
      // Those of folders that went with their goals go too.
      for (const one of weights.keys()) if (!existsSync(one)) weights.delete(one);
      weights.set(place, { at, its });
      return its;
    }));
    return { files: files.slice(0, mostNamed), more: Math.max(0, files.length - mostNamed), again: weighed };
  }

  /** A goal that is done lands once more. */
  async function bringHome(goalId: string, seen: string, bring: boolean): Promise<void> {
    const lands = await wouldBring(goals.get(goalId));
    // Pressed twice: by now it lands, or has landed.
    if (goals.get(goalId).state !== 'done' || !lands) return;
    if (lands.seen !== seen) throw new Refused('goal-moved', words().notAsSeen);
    const branch = await lineOf(homeward(goals.get(goalId)));
    if (goals.get(goalId).state !== 'done') return;
    store.inOne(() => {
      store.goals.change(goalId, { land: homeward(goals.get(goalId)).land });
      line.add({ goalId, branch, does: 'land' });
      goals.landing(goalId);
      store.settings.set(goalId, 'bring', bring);
      for (const name of ['landing', 'stuck', 'stuckBack', 'beside', 'also', 'alone']) store.settings.set(goalId, name, null);
    });
    kick(branch);
  }

  /** Once more, with all the person has said so far. */
  function again(goalId: string): void {
    store.inOne(() => {
      goals.landing(goalId);
      for (const name of ['landing', 'stuck', 'alone']) store.settings.set(goalId, name, null);
    });
    joinLine(goalId);
  }
  /** One that is to land, and has no place in a line yet. */
  function joinLine(goalId: string): void {
    void lineOf(goals.get(goalId)).then((branch) => {
      // The next core finds it by its state.
      if (closing.signal.aborted) return;
      return retry(`That goal ${goalId} is to land could not be written down.`, () => line.add({ goalId, branch, does: 'land' })).then(() => kick(branch));
    });
  }

  const isUnderWay = (goalId: string): boolean => {
    const entry = line.of(goalId);
    return ['landing', 'done'].includes(goals.get(goalId).state) || (entry !== null && (entry.due === undefined || entry.due <= now()));
  };

  /** Looks at what one press is about, and gives back what writes it down: all at once, right after the last look. Null: it is under way already. */
  async function look(goalId: string, { seen, also = [], bring = false, commitMessage }: Press): Promise<{ sight: Sight; branch: string; write(due?: number): void } | null> {
    if (isUnderWay(goalId)) return null;
    const isReady = () => goals.get(goalId).state === 'ready';
    const wasReady = isReady();
    const sight = (await goals.see(goalId))!;
    const lands = isReady() ? await willDo(goals.get(goalId), sight) : null;
    const branch = await lineOf(goals.get(goalId));
    if (isUnderWay(goalId)) return null;
    const its = words();
    if (wasReady && (!isReady() || (lands?.seen ?? '') !== seen)) throw new Refused('goal-moved', its.notAsSeen);
    const paths = also.map(({ path }) => path);
    const changed = goals.changed(goalId, sight, paths);
    const wrong = also.filter(({ path, mark }) => changed.includes(path) || sight.apart.find((file) => file.path === path)?.id !== mark);
    if (wrong.length > 0) throw new Refused('goal-moved', its.notThat(wrong.map(({ path }) => path)));
    const along = goingAlong(goals.get(goalId), sight, paths);
    if (along.length > 0) throw new Refused('goal-apart', its.goesAlong(along));
    return { sight, branch, write: (due) => store.inOne(() => {
      const { state, land } = goals.get(goalId);
      move(state, 'landing');
      store.settings.set(goalId, 'also', paths);
      store.settings.set(goalId, 'bring', bring);
      store.settings.set(goalId, 'message', commitMessage ?? null);
      const files = [...sight.own, ...sight.apart.filter(({ path }) => paths.includes(path))];
      store.settings.set(goalId, 'files', files.map(({ path, added, removed }) => ({ path, added, removed })));
      const entry: Entry = { goalId, branch, does: 'land', land, ...(due !== undefined && { alone: true, due }) };
      line.add(entry);
      // Nobody is before it: then it was never seen to wait.
      if (due === undefined && !running.has(branch) && line.next(branch)?.goalId === goalId) take(entry);
    }) };
  }

  /** Goals that were taken back and get their next round right now. */
  const beginning = new Map<string, Promise<void>>();

  async function beginAgain(goalId: string, text: string): Promise<boolean> {
    const goal = goals.get(goalId);
    const { leadChatId, projectId, title } = goal;
    if (goal.state !== 'done' || !(store.settings.get(goalId, 'landed') as Landed | null)?.back) return false;
    goals.mayGoOn(leadChatId);
    if (isBusy(leadChatId)) refuse('busy', 'The agent is at work. Stop it first, or wait for its end.');
    const its = await whereOf(store, goal);
    if (!its) throw new Refused('goal-moved', words().notAsSeen);
    const { base, tree } = await onceMore(its).catch((error) => { throw error instanceof Stop ? new Refused('cannot', words().clash(error.stuck, its.into)) : error; });
    const place = await makeFolder(projectId, title, base);
    await layIn((await topOf(place.folder))!, tree);
    const beginRound = await goals.again(goalId, { ...place, cutFrom: its.into }, null);
    await without([leadChatId], [], async () => store.inOne(() => {
      beginRound(leadChatId);
      store.chats.change(leadChatId, { ...place, cutFrom: its.into, archivedAt: null, ...noSession });
      store.settings.set(leadChatId, leftFolder, true);
      folderIsNew(store, leadChatId);
      goals.tellMaker(goalId, text);
    }));
    return true;
  }

  return {
    willDo,
    /**
     * The press on the button, for what the person had before them: `seen` is that of `lands`, and `also` names files that are not the goal's
     * alone, `bring` is for what Git ignores in its worktree. Pressed again while it lands, or after, it does nothing.
     */
    async press(goalId: string, press: Press): Promise<void> {
      if (goals.get(goalId).state === 'done') return press.seen.startsWith(bringing) ? bringHome(goalId, press.seen, press.bring ?? false) : undefined;
      if (agentCommits.isOn(goalId)) return;
      const agent = await forAgent(goalId, press);
      const its = await look(goalId, press);
      if (!its || agentCommits.isOn(goalId)) return;
      if (agent) return insistRests(goalId), agentCommits.begin(goalId, press, agent);
      its.write();
      kick(its.branch);
    },

    /** One press for several: each lands after the one before it. What cannot is left as it is and named; the others land. */
    async pressAll(all: { goalId: string; seen: string }[]): Promise<void> {
      const looks: (NonNullable<Awaited<ReturnType<typeof look>>> & { id: string; readyAt: number; files: string[]; agent: Awaited<ReturnType<typeof forAgent>> })[] = [];
      const refused: string[] = [];
      const known = new Map(all.map((one) => [one.goalId, one]));
      for (const { goalId, seen } of known.values()) {
        try {
          const readyAt = goals.get(goalId).changedAt;
          if (goals.get(goalId).state === 'done' || agentCommits.isOn(goalId)) continue;
          const agent = await forAgent(goalId, { seen });
          if (agent) insistRests(goalId);
          const its = await look(goalId, { seen });
          if (its) looks.push({ ...its, id: goalId, readyAt, agent, files: its.sight.own.map(({ path }) => path) });
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          refused.push(goalId);
        }
      }
      const branches = store.inOne(() => orderOf(looks).flatMap((id) => {
        // While the others were looked at it may have gone back to work, or somebody has pressed.
        if (isUnderWay(id)) return [];
        if (goals.get(id).state !== 'ready') return refused.push(id), [];
        const { write, branch, agent } = looks.find((one) => one.id === id)!;
        if (agent) {
          // Pressed on another page meanwhile, or its agent is at work.
          if (agentCommits.isOn(id)) return [];
          if (isBusy(goals.get(id).leadChatId)) return refused.push(id), [];
          return agentCommits.begin(id, { seen: known.get(id)!.seen }, agent), [];
        }
        write();
        return [branch];
      }));
      for (const branch of new Set(branches)) kick(branch);
      if (refused.length === 0) return;
      const names = refused.map((id) => store.goals.get(id)?.title ?? id);
      throw new Refused('goal-moved', say()('landing.notAll', { goals: someOf(say(), names) }));
    },

    /** The person says no while it waits. It stays ready, and lands when it is pressed. */
    notYet(goalId: string): void {
      const { state } = goals.get(goalId);
      const entry = line.of(goalId);
      if (entry?.does === 'land' && !entry.began && state === 'ready') line.done(goalId);
      agentCommits.callOff(goalId);
    },
    /** A turn of this chat is over: it may be the one in which the agent was to commit. */
    turnOver: (chatId: string): Promise<void> => agentCommits.turnOver(chatId).catch(unlessClosed),

    /** The key that began it was taken back: what waits leaves the line and stays ready, what lands ends as long as that is in time (`land.ts`). */
    callOff(goalId: string, key: string): void {
      const { state, leadChatId } = goals.get(goalId);
      if (state === 'landing') return store.settings.set(goalId, calledOff, key);
      if (state !== 'ready' || line.of(goalId)?.does !== 'land') return;
      store.inOne(() => {
        line.done(goalId);
        tellIn(leadChatId, 'warning', say()('landing.keyTaken', { key }));
      });
    },

    /** Undoes what it landed. Pressed again while that is done, or after, it does nothing. */
    async takeBack(goalId: string, seen: string): Promise<void> {
      const goal = goals.get(goalId);
      const its = await takenOf(store, goal);
      if (line.of(goalId) || (store.settings.get(goalId, 'landed') as Landed | null)?.back) return;
      if (its?.says.seen !== seen) throw new Refused('goal-moved', its ? words().notAsSeen : say()('landing.nothingBack', { into: goal.land.into ?? goal.cutFrom ?? '' }));
      const branch = asLine({ ...its, branch: its.into });
      line.add({ goalId, branch, does: 'back' });
      kick(branch);
    },

    /** One that was taken back begins another round, in a folder of its own cut from the branch as it is, with the old change in it. False: it was not. */
    async workAgain(goalId: string, text: string): Promise<boolean> {
      const { round } = goals.get(goalId);
      // Pressed in two windows: the second waits for the first, and finds the round begun.
      while (beginning.has(goalId)) await beginning.get(goalId);
      goals.stillIn(goalId, round);
      const work = beginAgain(goalId, text);
      beginning.set(goalId, work.then(() => {}, () => {}).finally(() => beginning.delete(goalId)));
      return work;
    },

    /** After `goal_ready`. */
    consider,
    /** Looks at those that became ready right before the last core ended. */
    begin(): void {
      for (const { scope } of store.settings.ofName('toJudge')) void consider(scope);
      void agentCommits.resume().catch(unlessClosed);
    },
    /** The person has seen that it landed without them. */
    seen(goalId: string): void {
      const { state } = goals.get(goalId);
      if (!store.settings.get(goalId, 'landedAlone')) return;
      store.inOne(() => {
        store.settings.set(goalId, 'landedAlone', null);
        store.goals.change(goalId, { state });
      });
    },
    lately: judge.lately,

    /** An answer to the question of a landing that was stuck. False: this was none, or it is words for the agent. */
    answer(goalId: string, text: string): boolean {
      const goal = goals.get(goalId);
      const about = goal.question?.about;
      if (about?.kind !== 'landing') return false;
      const { why } = about;
      const [yes, later] = goal.question!.options;
      if (text === later) goals.asBefore(goalId, why.kind !== 'unproven');
      else if (text !== yes) return false;
      else if (mends(why)) goals.mend(goalId, orderFor(why, goal));
      else {
        store.inOne(() => {
          if (why.kind === 'dirty' && why.why === 'large') store.settings.set(goalId, 'large', why.files);
          if (why.kind === 'rule' && why.how === 'ask') store.settings.set(goalId, allowedOnce, why.command);
          // Beside those agreed to before: they may be in different folders, and are asked about one after the other.
          if (why.kind === 'working') store.settings.set(goalId, 'beside', [...((store.settings.get(goalId, 'beside') ?? []) as string[]), ...(why.ids ?? [])]);
          goals.asBefore(goalId, true);
        });
        again(goalId);
      }
      return true;
    },

    /** At the start of a core, before it holds its runners again. */
    resume(): void {
      try {
        // Begun with an older core, or right before the line could be written.
        for (const { id, state } of store.goals.list()) {
          if (state !== 'landing' || line.of(id)) continue;
          const note = store.settings.get(id, 'landing') as Note | null;
          if (note) line.add({ goalId: id, branch: asLine(note.route), does: 'land', began: true });
          else joinLine(id);
        }
      } catch (error) {
        console.error('What was landing could not be put in line:', error);
      }
      // Nobody could say no while there was no core: their minute begins anew.
      for (const entry of line.all()) {
        if (!entry.alone || entry.began) continue;
        line.add({ ...entry, due: now() + aMinute });
        wakeAt(now() + aMinute, entry.branch);
      }
      for (const branch of new Set([...line.all(), ...line.allOwed()].map((one) => one.branch))) kick(branch);
    },

    /** What a goal opened says of its landing. */
    async of(goalId: string, sight: Sight | null): Promise<Pick<Goal, 'lands' | 'ignored' | 'message' | 'stuck' | 'landed' | 'takesBack'>> {
      const goal = goals.get(goalId);
      const why = store.settings.get(goalId, 'stuck') as Stuck | null;
      const what = store.settings.get(goalId, 'landed') as Landed | null;
      const lands = await willDo(goal, sight);
      const taken = goal.state === 'done' ? await takenOf(store, goal).catch((error) => (console.error(`Whether goal ${goalId} can be taken back cannot be told:`, error), null)) : null;
      const isDue = goal.state === 'ready' || goal.state === 'done';
      const ignored = isDue ? await ignoredOf(goal, lands, sight ?? (await goals.seeOver(goalId))).catch((error) => (console.error(`What Git ignores in the folder of goal ${goalId} cannot be told:`, error), null)) : null;
      return {
        lands,
        ignored,
        ...(goal.state === 'ready' && { message: messageOf(goal) }),
        stuck: why && { why, text: inWords(goal, why) },
        landed: what && { what, text: words().landed(what) },
        takesBack: taken && taken.says,
      };
    },

    /** Leaves a landing where it is; the next core goes on from its last note. */
    close(): void {
      closing.abort();
      deaf();
    },
  };
}

type Mendable = Extract<Stuck, { kind: 'conflict' | 'tests' | 'unproven' }>;
/** Only these are work for an agent. */
const mends = (why: Stuck): why is Mendable => ['conflict', 'tests', 'unproven'].includes(why.kind);

function orderFor(why: Mendable, goal: GoalNow): string {
  if (why.kind === 'unproven') return why.files[0] ? order('unproven', { files: why.files.join(', ') }) : order('unprovenSomewhere');
  const into = why.kind === 'conflict' && why.with ? why.with : (goal.land.into ?? goal.cutFrom ?? 'the main branch');
  return why.kind === 'conflict' ? order('conflict', { into, files: why.files.join(', ') }) : order('red', { into, said: why.said.trim().slice(-3000) });
}
