import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';

import { z } from 'zod';

import { abouts } from '../../adapters/index.ts';
import type { Fence, Permission } from '../../protocol/commands.ts';
import { mostProofPictures, type Proof, type ProofKind, type ProofPicture } from '../../protocol/goals.ts';
import { type Taken, wayThrough } from '../../protocol/way-through.ts';
import { allSteps, type Land, showsPictures, type StepAgent, type WayShown, type Workflow } from '../../protocol/workflows.ts';
import { newId } from '../../protocol/ids.ts';
import { agentsIn } from '../../protocol/services.ts';
import { refusedBy } from '../permissions/judge.ts';
import { slugOf } from '../presets.ts';
import type { ProofRow } from '../store/goals.ts';
import type { beforeOn } from './before.ts';
import type { Book, GoalNow, Ports } from './book.ts';
import type { Climb } from './climb.ts';
import { inTurn, measure, minutesFor, readTarget, runCheck, type Ran } from './check-run.ts';
import { stillMissing, stillWanted, wants } from './levels.ts';
import { commandsOf, isTooMuch, kindsOf, notBuilt, type Seen, shownOf, standing, type Standing, triesLeft, wantedOf } from './on-way.ts';
import { Refused } from './states.ts';
import { asProven, changedSince, changedSinceTree, type Sight, sightOf, workSince } from './sight.ts';
import { onlyTests, plainTests, stillRed } from './test-commands.ts';
import { wordsIn, type Say } from '../words/words.ts';
import { someOf } from './landing-words.ts';

/** What an agent can say it has shown. */
export const ClaimSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tests'), command: z.string().min(1) }),
  z.object({ kind: z.literal('measure'), command: z.string().min(1), target: z.string().optional() }),
  z.object({ kind: z.enum(['read', 'tried']), text: z.string(), found: z.number().int().nonnegative(), fixed: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('missing'), text: z.string().trim().min(1) }),
]);
export type Claim = z.infer<typeof ClaimSchema>;

const judges = new Set<string>(abouts().filter(({ judgesProofs }) => judgesProofs).map(({ id }) => id));

/** Through a check no agent gets to run what it could not run itself. In `auto` it goes only where the agent's judge has seen the command. */
export function mayRun(command: string, { adapter, permission, tests, agreed }: { adapter: string; permission: Permission; tests: string | null; agreed: string[] }): boolean {
  return permission === 'free' || (permission === 'auto' && judges.has(adapter)) || command === tests || agreed.includes(command);
}

/** The setting of a chat that looks at a copy of the files: how they were when that was made. */
export const lookedAt = 'looked-at';

/** The setting of a goal with the command that may run one more time, though a rule wants to be asked. */
export const allowedOnce = 'allowedOnce';

/** The setting of a goal of which somebody has finished a part who writes the code for whoever plans it. Kept, as that one may get another task, or another model, later. */
export const built = 'built';

/** What was said to a goal on its way through a workflow of the person's own, in this round. What hangs on its files goes when they change. */
interface OnWay {
  round: number;
  /** The questions the person said yes to. */
  agreed: string[];
  /** What the commands of conditions said. */
  said: Record<string, boolean>;
  /** Failures count from when the person last said to go on. */
  since: number;
  lands: Lands;
  /** The files as they were when the last question was asked: a yes is for those. */
  asked?: ReturnType<typeof asProven>;
  /** Its steps as they stood when it was ready, for whoever looks once it is over. */
  taken?: WayShown;
}
/** How the way by which a goal was ready lands. `project`: as the project has it. `pressed`: the person wanted to see it as it was, so nothing lands by itself. */
type Lands = NonNullable<Land['how']> | 'project' | 'pressed';
export const onWay = 'onWay';

/** How a command came to its end. */
export const endOf = (say: Say, { stopped, exitCode, took }: Ran, minutes: number): string =>
  stopped === 'limit' ? say('goal.stopped', { count: minutes }) : exitCode === null ? say('goal.notRun') : say('goal.ended', { code: String(exitCode), seconds: took / 1000 });

export type Proofs = ReturnType<typeof proofsOn>;

export function proofsOn(ports: Ports, book: Book, beginning: Pick<ReturnType<typeof beforeOn>, 'mayRun'>, climb: Pick<Climb, 'proved'>) {
  const { store, settings, environment, now, fence: fenceOf, ruleOn = () => null } = ports;
  const inQueue = inTurn();
  const running = new Set<{ goalId: string; stop: AbortController; over: Promise<unknown> }>();

  const workflowOf = (goal: GoalNow) => settings.ofChat(goal.leadChatId, goal.projectId).workflow;
  const saidTo = (goal: GoalNow): OnWay => {
    const its = store.settings.get(goal.id, onWay) as OnWay | null;
    return its?.round === goal.round ? its : { round: goal.round, agreed: [], said: {}, since: 0, lands: 'pressed' };
  };
  const keep = (goalId: string, part: Partial<OnWay>) => store.settings.set(goalId, onWay, { ...saidTo(book.get(goalId)), ...part });

  /** A preset that is gone cannot hold a goal up for ever: then any other agent will do. */
  const teamOf: Seen['teamOf'] = ({ who, agents }) => {
    const preset = agents || who === null ? undefined : ports.presets?.().find((one) => slugOf(one) === who);
    return agents ?? (preset ? agentsIn(preset) : null);
  };
  function isBy(chatId: string | null, { adapter, model }: StepAgent): boolean {
    const chat = chatId === null ? null : store.chats.get(chatId);
    return chat?.adapter === adapter && (model === null || chat.options.model === model);
  }

  /** Whether one of those who write the code has finished a part of this goal. Of one that is sent back it still counts, for a small mend needs nobody else; the next round of a schedule is a whole new work. */
  const isBuilt = (goal: GoalNow): boolean => !workflowOf(goal)?.builders || store.settings.get(goal.id, built) === true;

  /** Where a goal with a workflow stands on its way; null: it has none. */
  function onItsWay(goal: GoalNow, sight: Sight): (Taken & { checks: Standing[]; open: Standing[] }) | null {
    const way = settings.ofChat(goal.leadChatId, goal.projectId);
    if (!way.workflow) return null;
    const { agreed, said, since } = saidTo(goal);
    const proofs = ofRound(goal);
    const hasFailed = store.proofs.ofGoal(goal.id).some(({ kind, ok }) => !ok && kind !== 'missing');
    const taken = wayThrough(way.workflow, { files: filesOf(sight), hasFailed, said, needsTests: way.wants.includes('tests') });
    const checks = standing(taken.checks, way.workflow, { proofs, agreed, tests: settings.of(goal.projectId).tests, teamOf, isBy, since });
    return { ...taken, checks, open: checks.filter(({ state }) => state !== 'done') };
  }
  function stepsOf(goalId: string, sight: Sight): WayShown | null {
    const goal = book.get(goalId);
    const its = onItsWay(goal, sight);
    if (!its) return null;
    const { name, builders } = workflowOf(goal)!;
    return { name, ...(builders && { built: { state: isBuilt(goal) ? 'done' : 'open', agents: builders } }), steps: shownOf(its.checks, its) };
  }

  /** Whether a trial by this chat has to show pictures: a step that is still open wants them, and may be taken by it. */
  const wantsPictures = (goal: GoalNow, sight: Sight, chatId: string): boolean =>
    onItsWay(goal, sight)?.open.some((check) => showsPictures(check) && 'who' in check && (teamOf(check)?.some((one) => isBy(chatId, one)) ?? true)) ?? false;

  const filesOf = ({ own, apart, isBlind }: Sight) => (isBlind ? null : [...own, ...apart.filter(({ mine, by }) => mine || by.length === 0)]);

  const provenOf = (goalId: string) => store.settings.get(goalId, 'proven') as ReturnType<typeof asProven> | null;

  /**
   * Proofs that are not old were all shown with the files under `proven`. A goal that is ready goes back to work by itself when its files are
   * not those any more; one that lands writes files itself, and looks for itself.
   */
  function note(goalId: string, sight: Sight): void {
    const { state, endedAt, leadChatId } = book.get(goalId);
    if (endedAt !== null || state === 'landing') return;
    const changed = changedSince(provenOf(goalId), sight, state === 'ready' ? 'own' : 'any');
    if (changed.length === 0) return;
    store.inOne(() => {
      store.proofs.makeOld(goalId);
      if (store.settings.get(goalId, onWay)) keep(goalId, { agreed: [], said: {} });
      store.settings.set(goalId, 'proven', asProven(sight));
      if (state !== 'ready') return;
      book.go(goalId, 'working');
      store.settings.set(goalId, 'wasReady', book.get(goalId).changedAt);
      // `['']`: nobody can name them.
      const say = book.say();
      ports.say(leadChatId, 'warning', changed[0] ? say('goal.notReadyAnyMore', { files: someOf(say, changed, 5) }) : say('goal.notReadySomewhere'));
    });
  }

  /** The files of a goal as they are now, and what follows from it. */
  async function see(goalId: string): Promise<Sight> {
    const sight = await sightOf(store, book.get(goalId));
    note(goalId, sight);
    return sight;
  }

  const ofRound = ({ id, round }: GoalNow): ProofRow[] => store.proofs.ofGoal(id).filter((proof) => proof.round === round);

  const agreedIn = (projectId: string) => (store.settings.get(projectId, 'agreedCommands') ?? []) as string[];

  /** The person let its maker run exactly this, here: a check of the same goal needs no second yes. What an agent allowed its helper is none of theirs. */
  function wasAllowed(goal: GoalNow, command: string): boolean {
    const chat = store.chats.get(goal.leadChatId)!;
    const last = chat.parentChatId === null ? store.asks.lastOnCommand(chat.id, command) : null;
    return last !== null && last.allows && path.resolve(chat.folder, last.folder ?? '') === path.resolve(goal.folder);
  }

  async function run(goal: GoalNow, command: string, fence: Fence | undefined): Promise<{ ran: Ran; text: string; said: string; before: Sight }> {
    const stop = new AbortController();
    const minutes = minutesFor(store.settings, goal.projectId);
    const over = inQueue(goal.projectId, async () => {
      const before = await sightOf(store, goal);
      const ran = await runCheck(command, { folder: goal.folder, environment: environment({ project: goal.projectId, folder: goal.folder }), limit: minutes * 60_000, signal: stop.signal, fence });
      const withEnd = (say: Say) => `${ran.tail.trimEnd()}\n${endOf(say, ran, minutes)}`.trimStart();
      return { before, ran, text: withEnd(book.say()), said: withEnd(wordsIn('en')) };
    });
    const one = { goalId: goal.id, stop, over };
    running.add(one);
    return over.finally(() => running.delete(one));
  }

  /** What stands of the claim once the core has looked for itself, and the files it was looked at with. */
  async function check(goal: GoalNow, claim: Claim, chatId: string): Promise<{ shown: Partial<Proof> & Pick<Proof, 'text' | 'ok'>; said?: string; ran?: Ran; before: Sight | { tree: string; own?: undefined } | null }> {
    if (claim.kind === 'missing') return { shown: { text: claim.text, ok: false }, before: null };
    if ('found' in claim) {
      const { text, found, fixed } = claim;
      const tree = store.settings.get(chatId, lookedAt) as string | null;
      return { shown: { text, found, fixed, ok: fixed >= found }, before: tree === null ? null : { tree } };
    }
    const target = claim.kind === 'measure' && claim.target ? readTarget(claim.target) : null;
    const { tests } = settings.of(goal.projectId);
    const chat = store.chats.get(chatId)!;
    const { adapter, options: { permission } } = chat;
    // Behind it goes everything: also what tests the project may start what the agent has just written.
    const fence = permission === 'fenced' ? fenceOf?.(chatId, goal.folder) : undefined;
    const isStep = commandsOf(workflowOf(goal) ?? { steps: [] }).has(claim.command);
    // The project's own command is the person's, as those of a workflow are, and behind the fence the agent runs this itself without a question.
    const ruleFor = (one: string) => (one === tests || isStep || fence ? null : ruleOn(chat, one));
    const isAllowed = (one: string): boolean => isStep || (ruleFor(one) ? store.settings.get(goal.id, allowedOnce) === one
      : Boolean(fence) || mayRun(one, { adapter, permission, tests, agreed: agreedIn(goal.projectId) }) || wasAllowed(goal, one) || (goal.leadChatId === chatId && beginning.mayRun(goal.id, one)));
    // The agent's own tests of what it changed prove the goal; all of them run when a landing merges something in. What is no plain test run proves
    // nothing, and for one it would have to ask for the person is not called: the project's command needs no yes.
    const command = claim.kind === 'tests' && !isStep && tests !== null && !(onlyTests(claim.command, goal.folder) && isAllowed(claim.command)) ? tests : claim.command;
    const rule = ruleFor(command);
    if (rule?.how === 'refuse') throw new Refused('rule', refusedBy(rule.text));
    if (!isAllowed(command)) {
      const say = book.say();
      // One yes for all goals to come, where it is plain what tests this project.
      const its = claim.kind === 'tests' && !rule && tests === null ? plainTests(goal.folder) : null;
      const options = [...(its ? [say('goal.useTests', { command: its })] : []), ...(its === command ? [] : [say('goal.allow')]), say('goal.refuse')];
      // Asked for twice, or beside something else that waits: one question at a time.
      if (book.get(goal.id).state !== 'needs-you') book.ask(goal.id, { text: rule ? say('landing.rule.proof',{ rule: rule.text, command }) : say('goal.mayRun', { command }), options, about: { kind: 'command', command, ...(its && { tests: its }), ...(rule && { once: true }) } });
      throw new Refused('goal-asks', 'You may not run this command yourself, so the person was asked. End your turn; their answer comes as a message.');
    }
    // Allowed meanwhile in the chat, or for the project: then nobody has to answer it here as well.
    const asked = book.get(goal.id).question?.about;
    if (asked?.kind === 'command' && asked.command === command) book.go(goal.id, 'working');
    if (rule) store.settings.set(goal.id, allowedOnce, null);
    const { ran, text, said, before } = await run(goal, command, fence);
    if (ran.stopped === 'dropped') throw new Refused('goal-state', 'The check was stopped: the goal was dropped, or CinderTrack was closed.');
    if (claim.kind === 'tests') return { shown: { command, text, ok: ran.exitCode === 0 }, said, ran, before };
    const { value, ok } = measure(ran.tail, target);
    // 126 and 127: the shell found nothing to run, and a number in its complaint is no result. Other codes say nothing: `grep -c` ends with 1 at 0.
    const hasRun = ran.exitCode !== null && ran.exitCode !== 126 && ran.exitCode !== 127;
    const shown = { command, text, ok: ok && hasRun, ...(value !== undefined && { value }), ...(claim.target && { target: claim.target }) };
    return { shown, said, ran, before };
  }

  return {
    /** Its `text` is for the agent, so English; the one in the row is for the person. `tooMuch`: the check of a workflow that has failed more often than the person allows. `left`: so many more failures until then; null: nobody would be asked. */
    async prove(goalId: string, claim: Claim, fromChat: string, pictures: ProofPicture[] = []): Promise<{ proof: Proof; tooMuch: Standing | null; left: number | null }> {
      const goal = book.get(goalId);
      if (goal.endedAt !== null) throw new Refused('goal-state', `This goal is over: it is "${goal.state}".`);
      const roles = store.goalChats.ofGoal(goalId).filter(({ chatId }) => chatId === fromChat);
      if (roles.length === 0) throw new Refused('goal-not-yours', 'This chat does not work on this goal.');
      if ('found' in claim && roles.some(({ role }) => role === 'maker'))
        throw new Refused('proof-own', 'Another chat than the one that made the change has to do this.');

      const { shown, said, ran = null, before } = await check(goal, claim, fromChat);
      const sight = await see(goalId);
      const changed = before === null ? [] : before.own ? changedSince(asProven(before), sight, 'any') : await changedSinceTree(goal, before.tree, sight);
      const isOld = changed.length > 0;
      // Nobody pays for pictures that no step wants.
      const isSeen = claim.kind === 'tried' && (onItsWay(goal, sight)?.checks.some(showsPictures) ?? false);
      // What this chat showed of the same files before still holds.
      const seen = !isSeen ? [] : pictures.length > 0 ? pictures : (ofRound(goal).findLast((one) => one.chatId === fromChat && !one.old && one.pictures)?.pictures ?? []);
      if (isSeen && shown.ok && !isOld && seen.length === 0 && wantsPictures(goal, sight, fromChat))
        throw new Refused('proof-pictures', `Nothing was shown: the person wants to see it. Call goal_prove again with at least one picture and at most ${mostProofPictures}: {path, caption}, of what this change made look different. If none can be taken, say why in your last message and leave goal_prove.`);
      // It counts for the round it was begun in, and for the files it was begun with.
      const proof = {
        id: newId(), round: goal.round, kind: claim.kind, ...shown, old: isOld, ...(seen.length > 0 && { pictures: seen }), chatId: fromChat, at: now(),
      };
      store.inOne(() => {
        note(goalId, sight);
        if (before && !isOld) store.settings.set(goalId, 'proven', asProven(sight));
        store.proofs.add({ ...proof, goalId });
        climb.proved(goalId, proof, sight, ran);
      });
      const workflow = workflowOf(goal);
      const its = workflow && onItsWay(book.get(goalId), sight);
      const [shownNow, since] = [{ proofs: ofRound(goal), tests: settings.of(goal.projectId).tests, teamOf, isBy }, saidTo(goal).since];
      const tooMuch = its && isTooMuch(proof, its.checks, workflow, shownNow, since);
      const left = its && !proof.ok && !proof.old ? its.checks.flatMap((check) => triesLeft(proof, check, workflow, shownNow, since) ?? []) : [];
      return { proof: { ...proof, text: said ?? proof.text }, tooMuch, left: left.length > 0 ? Math.min(...left) : null };
    },
    see,
    wantsPictures: async (goalId: string, chatId: string): Promise<boolean> => { const sight = await see(goalId); return wantsPictures(book.get(goalId), sight, chatId); },
    /** Has the commands of conditions say which way a goal goes, as far as all before them is shown. Gives back the files as they are then. */
    async decide(goalId: string, first: Sight): Promise<Sight> {
      for (let sight = first; ;) {
        const goal = book.get(goalId);
        const its = onItsWay(goal, sight);
        if (!its?.decides || its.open.length > 0) return sight;
        const { id, command } = its.decides;
        const { permission } = store.chats.get(goal.leadChatId)!.options;
        const { ran } = await run(goal, command, permission === 'fenced' ? fenceOf?.(goal.leadChatId, goal.folder) : undefined);
        if (ran.stopped === 'dropped') throw new Refused('goal-state', 'The check was stopped: the goal was dropped, or CinderTrack was closed.');
        const hasRun = ran.exitCode !== null && ran.exitCode !== 126 && ran.exitCode !== 127;
        // It may write files itself: then what was shown before it is old. Its own word stays, or one that always writes would never let go.
        sight = await see(goalId);
        store.inOne(() => {
          keep(goalId, { said: { ...saidTo(goal).said, [id]: !hasRun || ran.exitCode === 0 } });
          if (!hasRun) ports.say(goal.leadChatId, 'warning', book.say()('goal.step.cannotTell', { command }));
        });
      }
    },
    /** The check that comes next, if it is a question to the person. */
    asksNext(goalId: string, sight: Sight): Extract<Standing, { kind: 'ask' }> | null {
      const goal = book.get(goalId);
      const next = onItsWay(goal, sight)?.open[0];
      return next?.kind === 'ask' && isBuilt(goal) ? next : null;
    },
    /** It is asked now, with the files like this. */
    asks: (goalId: string, sight: Sight): void => keep(goalId, { asked: asProven(sight) }),
    /** Whether the files are still those with which it was asked. */
    isAsAsked(goalId: string, sight: Sight): boolean {
      const { asked } = saidTo(book.get(goalId));
      return asked === undefined || changedSince(asked, sight, 'any').length === 0;
    },
    agreeTo: (goalId: string, stepId: string): void => keep(goalId, { agreed: [...saidTo(book.get(goalId)).agreed, stepId] }),
    /** The person wants it to go on: what has failed so far counts no more. */
    forgive: (goalId: string): void => { if (workflowOf(book.get(goalId))) keep(goalId, { since: now() }); },
    /** Its workflow is another one now. What the person and the commands said holds only for the steps that are still the same. */
    follow(goalId: string, had: Workflow | null): void {
      if (!store.settings.get(goalId, onWay)) return;
      const partsOf = (its: Workflow | null) => new Map(allSteps(its?.steps ?? []).flatMap((step): [string, unknown][] => (step.kind === 'branch' ? step.cases.map(({ id, when }) => [id, when]) : [[step.id, step]])));
      const [before, after] = [partsOf(had), partsOf(workflowOf(book.get(goalId)))];
      const isSame = (id: string) => after.has(id) && isDeepStrictEqual(before.get(id), after.get(id));
      const { agreed, said } = saidTo(book.get(goalId));
      keep(goalId, { agreed: agreed.filter(isSame), said: Object.fromEntries(Object.entries(said).filter(([id]) => isSame(id))) });
    },
    /** It is ready by this way: how that lands. Null: it has no workflow. `asItIs`: the person wants to see it, whatever way it took. */
    landsBy(goalId: string, sight: Sight, asItIs = false): Lands | null {
      const its = onItsWay(book.get(goalId), sight);
      if (!its) return null;
      const lands = asItIs || !its.lands ? 'pressed' : (its.lands.how ?? 'project');
      keep(goalId, { lands, taken: stepsOf(goalId, sight)! });
      return lands;
    },
    /** How a goal that is ready lands. A goal without a workflow lands as its project has it. */
    landsNow: (goalId: string): Lands => (workflowOf(book.get(goalId)) ? saidTo(book.get(goalId)).lands : 'project'),
    /** The commands of its workflow that have passed in this round, in their order: a landing that merges something in runs them again. */
    passed(goalId: string): string[] {
      const goal = book.get(goalId);
      // One that is old stands on a way that the goal has left.
      const last = new Map(ofRound(goal).filter(({ kind, old }) => kind === 'tests' && !old).map(({ command, ok }) => [command, ok]));
      return allSteps(workflowOf(goal)?.steps ?? []).flatMap((step) => (step.kind === 'run' && step.command !== null && last.get(step.command) ? [step.command] : []));
    },
    /** Whether the person wrote this command into its workflow. */
    isOwn: (goal: GoalNow, command: string): boolean => commandsOf(workflowOf(goal) ?? { steps: [] }).has(command),
    /** For its page. */
    steps: stepsOf,
    /** Of one that has landed. */
    stepsKept(goalId: string): OnWay['taken'] | null {
      const { taken } = saidTo(book.get(goalId));
      return taken ? { ...taken, steps: taken.steps.map((step) => (step.kind === 'land' ? { ...step, state: 'done' } : step)) } : null;
    },
    /** This helper of a goal, which checks nothing, has ended well. Within a transaction. */
    worked(goalId: string, chatId: string): void {
      if (workflowOf(book.get(goalId))?.builders?.some((one) => isBy(chatId, one))) store.settings.set(goalId, built, true);
    },
    /** What is still open, for files as they are now, and how an agent is told of it. `isDone`: nothing is. `isUnbuilt`: none of those who are to write the code has. */
    wanted(goalId: string, sight: Sight): { missing: ProofKind[]; says: string; isDone: boolean; isUnbuilt: boolean } {
      const goal = book.get(goalId);
      const way = settings.ofChat(goal.leadChatId, goal.projectId);
      const its = onItsWay(goal, sight);
      const isUnbuilt = !isBuilt(goal);
      if (its) return { missing: kindsOf(its.open), says: `${isUnbuilt ? `${notBuilt(way.workflow!)} ` : ''}${wantedOf(its.open, its.decides, way)}`, isDone: its.open.length === 0 && its.decides === null && !isUnbuilt, isUnbuilt };
      const missing = stillMissing(wants(way, filesOf(sight)), ofRound(goal));
      return { missing, says: stillWanted(missing, way), isDone: missing.length === 0, isUnbuilt };
    },
    /** The files the goal had a hand in, and those of `also`, that are not as they were when they were proven. */
    changed(goalId: string, sight: Sight, also: string[] = []): string[] {
      const { ids } = provenOf(goalId) ?? { ids: {} as Record<string, string> };
      const later = sight.apart.filter(({ path, id }) => also.includes(path) && ids[path] !== id).map(({ path }) => path);
      return [...new Set([...changedSince(provenOf(goalId), sight, 'own'), ...later])];
    },
    /** The landing itself has brought the files to this and has tested them. */
    standsAs: (goalId: string, sight: Sight): void => store.settings.set(goalId, 'proven', asProven(sight)),
    /** What the last trial that showed something saw, as long as the files are the same. */
    pictures: (goal: GoalNow): ProofPicture[] => ofRound(goal).findLast(({ old, pictures }) => !old && pictures)?.pictures ?? [],
    /** The last word of each kind in this round, as long as the files are the same. */
    known(goal: GoalNow): Proof[] {
      // The commands of a workflow stand beside each other: one that is red is not green because another came after it.
      const isMany = workflowOf(goal) !== null;
      const last = [...new Map(ofRound(goal).map((proof) => [isMany && proof.kind === 'tests' ? `tests ${proof.command}` : proof.kind, proof])).values()].filter((proof) => !proof.old);
      const ofTests = last.filter(({ kind }) => kind === 'tests');
      const word = ofTests.find(({ ok }) => !ok) ?? ofTests.at(-1);
      return last.filter((proof) => proof.kind !== 'tests' || proof === word);
    },
    /** Which tests: those that were red the last time in this round, beside the ones that prove the goal; and the project's one command, where it has not set any. */
    tested(goal: GoalNow): { red: string[]; offers?: string } {
      const proven = ofRound(goal).filter(({ kind, command }) => kind === 'tests' && command);
      const since = (store.settings.get(goal.id, 'backAt') as number | null) ?? workSince(store, goal);
      const red = stillRed([...store.commandsSince(goal.leadChatId, since), ...proven.map(({ command, ok, at }) => ({ command: command!, ok, at }))]);
      const offers = proven.length > 0 && goal.endedAt === null && settings.of(goal.projectId).tests === null ? plainTests(goal.folder) : null;
      return { red: red.filter((command) => command !== proven.at(-1)?.command), ...(offers && { offers }) };
    },
    agree(projectId: string, command: string): void {
      store.settings.set(projectId, 'agreedCommands', [...new Set([...agreedIn(projectId), command])]);
    },
    stop(goalId: string): void {
      for (const one of running) if (one.goalId === goalId) one.stop.abort();
    },
    /** shortcut: a check outlives a core that is killed, not one that is closed; write its number down if that ever hurts. */
    async close(): Promise<void> {
      const all = [...running];
      for (const { stop } of all) stop.abort();
      await Promise.allSettled(all.map(({ over }) => over));
    },
  };
}
