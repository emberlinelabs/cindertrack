import path from 'node:path';

import { z } from 'zod';

import { abouts } from '../../adapters/index.ts';
import type { Fence, Permission } from '../../protocol/commands.ts';
import type { Proof, ProofKind } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import { refusedBy } from '../permissions/judge.ts';
import type { ProofRow } from '../store/goals.ts';
import type { beforeOn } from './before.ts';
import type { Book, GoalNow, Ports } from './book.ts';
import type { Climb } from './climb.ts';
import { inTurn, measure, minutesFor, readTarget, runCheck, type Ran } from './check-run.ts';
import { stillMissing, wants } from './levels.ts';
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

/** How a command came to its end. */
export const endOf = (say: Say, { stopped, exitCode, took }: Ran, minutes: number): string =>
  stopped === 'limit' ? say('goal.stopped', { count: minutes }) : exitCode === null ? say('goal.notRun') : say('goal.ended', { code: String(exitCode), seconds: took / 1000 });

export type Proofs = ReturnType<typeof proofsOn>;

export function proofsOn(ports: Ports, book: Book, beginning: Pick<ReturnType<typeof beforeOn>, 'mayRun'>, climb: Pick<Climb, 'proved'>) {
  const { store, settings, environment, now, fence: fenceOf, ruleOn = () => null } = ports;
  const inQueue = inTurn();
  const running = new Set<{ goalId: string; stop: AbortController; over: Promise<unknown> }>();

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
      store.settings.set(goalId, 'proven', asProven(sight));
      if (state !== 'ready') return;
      book.go(goalId, 'working');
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
    // The project's own command is the person's, and behind the fence the agent runs this itself without a question.
    const ruleFor = (one: string) => (one === tests || fence ? null : ruleOn(chat, one));
    const isAllowed = (one: string): boolean => (ruleFor(one) ? store.settings.get(goal.id, allowedOnce) === one
      : Boolean(fence) || mayRun(one, { adapter, permission, tests, agreed: agreedIn(goal.projectId) }) || wasAllowed(goal, one) || (goal.leadChatId === chatId && beginning.mayRun(goal.id, one)));
    // The agent's own tests of what it changed prove the goal; all of them run when a landing merges something in. What is no plain test run proves
    // nothing, and for one it would have to ask for the person is not called: the project's command needs no yes.
    const command = claim.kind === 'tests' && tests !== null && !(onlyTests(claim.command, goal.folder) && isAllowed(claim.command)) ? tests : claim.command;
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
    /** Its `text` is for the agent, so English; the one in the row is for the person. */
    async prove(goalId: string, claim: Claim, fromChat: string): Promise<Proof> {
      const goal = book.get(goalId);
      if (goal.endedAt !== null) throw new Refused('goal-state', `This goal is over: it is "${goal.state}".`);
      const roles = store.goalChats.ofGoal(goalId).filter(({ chatId }) => chatId === fromChat);
      if (roles.length === 0) throw new Refused('goal-not-yours', 'This chat does not work on this goal.');
      if ('found' in claim && roles.some(({ role }) => role === 'maker'))
        throw new Refused('proof-own', 'Another chat than the one that made the change has to do this.');

      const { shown, said, ran = null, before } = await check(goal, claim, fromChat);
      const sight = await sightOf(store, goal);
      const changed = before === null ? [] : before.own ? changedSince(asProven(before), sight, 'any') : await changedSinceTree(goal, before.tree, sight);
      const isOld = changed.length > 0;
      // It counts for the round it was begun in, and for the files it was begun with.
      const proof = {
        id: newId(), round: goal.round, kind: claim.kind, ...shown, old: isOld, chatId: fromChat, at: now(),
      };
      store.inOne(() => {
        note(goalId, sight);
        if (before && !isOld) store.settings.set(goalId, 'proven', asProven(sight));
        store.proofs.add({ ...proof, goalId });
        climb.proved(goalId, proof, sight, ran);
      });
      return { ...proof, text: said ?? proof.text };
    },
    see,
    /** The files the goal had a hand in, and those of `also`, that are not as they were when they were proven. */
    changed(goalId: string, sight: Sight, also: string[] = []): string[] {
      const { ids } = provenOf(goalId) ?? { ids: {} as Record<string, string> };
      const later = sight.apart.filter(({ path, id }) => also.includes(path) && ids[path] !== id).map(({ path }) => path);
      return [...new Set([...changedSince(provenOf(goalId), sight, 'own'), ...later])];
    },
    /** The landing itself has brought the files to this and has tested them. */
    standsAs: (goalId: string, sight: Sight): void => store.settings.set(goalId, 'proven', asProven(sight)),
    /** What the level still asks for, for files as they are now. */
    missing(goalId: string, { own, apart, isBlind }: Sight): ProofKind[] {
      const goal = book.get(goalId);
      const files = isBlind ? null : [...own, ...apart.filter(({ mine, by }) => mine || by.length === 0)];
      return stillMissing(wants(settings.ofChat(goal.leadChatId, goal.projectId), files), ofRound(goal));
    },
    /** The last word of each kind in this round, as long as the files are the same. */
    known(goal: GoalNow): Proof[] {
      const last = new Map(ofRound(goal).map((proof) => [proof.kind, proof]));
      return [...last.values()].filter((proof) => !proof.old);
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
