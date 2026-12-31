import type { AgentOptions, Fence } from '../../protocol/commands.ts';
import type { GoalLine, GoalState, ProofKind } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import type { Stuck } from '../git/stuck.ts';
import type { Judge } from '../permissions/judge.ts';
import type { Preset } from '../../protocol/services.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import type { Settings } from '../settings.ts';
import type { Scale } from '../stats/scale.ts';
import type { Turn } from './budget.ts';
import { endCard } from './before.ts';
import { move, Refused } from './states.ts';
import { shareIn, wordsIn } from '../words/words.ts';

/** What goals need from the rest of the core. */
export interface Ports {
  store: Store;
  settings: Settings;
  /** The turns of all chats, or of these, that ran after this moment, those of a chat's earlier epochs too: what was taken back was still paid for. */
  turns(since: number, chatIds?: string[]): Turn[];
  /** What the provider's meter bears out of what is reckoned from tokens. Not there: all of it. */
  scale?: Scale;
  /** Puts a message into the chat's outbox. Must be done when it returns, because it is called within a transaction. `isTheirs`: a person wrote it, not the app. */
  send(chatId: string, text: string, isTheirs?: boolean): void;
  /** Refuses while the chat holds messages the person has stopped: words of theirs from elsewhere must neither let those go nor wait behind them unseen. */
  mayGoOn(chatId: string): void;
  /** The core itself says something in a chat. `itemId`: the id of that line (`endLine`). */
  say(chatId: string, level: 'info' | 'warning', text: string, itemId?: string): void;
  /** Lets the act that runs end, then stops the chat. */
  pause(chatId: string, how: 'after-act'): void;
  /** The person's shell environment, with what was set for the project. */
  environment(of: { project: string; folder: string }): NodeJS.ProcessEnv;
  /** The fence of this chat, around this folder; undefined: it has none. */
  fence?(chatId: string, folder: string): Fence | undefined;
  /** The folder for copies in which is tried what the tests of a goal hold; left out: that is not tried. */
  holdsIn?: string;
  /** What a person calls an agent; left out: its id. */
  nameOf?(adapter: string): Promise<string>;
  /** A goal has become ready: it may land by itself. */
  onReady?(goalId: string): void;
  language(): string;
  now(): number;
  /** Model and effort of a chat, told to its agent; must be done when it returns, because it is called within a transaction. Left out: no goal climbs, and none brings an agent of its own. */
  change?(chatId: string, part: Partial<Pick<AgentOptions, 'model' | 'effort' | 'climbs'>>): void;
  /** Does this at a time (`Clock`); left out: nothing happens by time alone. */
  at?(time: number, work: () => void): () => void;
  /** Looks now whether the computer has just slept, and says so where that is wanted (`slept`). */
  noteSleep?(): void;
  /** Those of the person, by which a workflow names other agents; left out: none can be told apart. */
  presets?(): Preset[];
  /** The rule of the person that speaks of a command this chat would have run. */
  ruleOn?: Judge['ruleOn'];
}

/** What an answer is about, so that the core never has to read it out of words. */
export type About =
  | { kind: 'agent' | 'lost' | 'not-ready' }
  /** Its agent has stopped short, or a check has failed too often, and this is still wanted. `says`: how the agent is told; left out by an older core. `tooOften`: the person wanted to be asked, so it stands whatever its agent does. */
  | { kind: 'left'; missing: ProofKind[]; says?: string; tooOften?: true }
  /** A question of the workflow. The first answer is the yes. */
  | { kind: 'step'; stepId: string }
  /** Whether to give it up; if not, this is asked again. */
  | { kind: 'drop'; back: Omit<Question, 'id'> }
  | { kind: 'landing'; why: Stuck }
  /** `tests`: the first answer makes this the command that tests the project. `once`: a rule wants to be asked each time, so a yes holds for one run. */
  | { kind: 'command'; command: string; tests?: string; once?: true }
  | { kind: 'cap'; of: 'goal' | 'chat'; next: number };
export interface Question {
  id: string;
  text: string;
  /** For `cap` the first one is the yes; for `command` the last one is the no. */
  options: string[];
  pictures?: NonNullable<GoalLine['question']>['pictures'];
  /** The option its agent recommends. */
  recommends?: string;
  /** Then it goes on with that (`clock.ts`). */
  goesOnAt?: number;
  about: About;
}
export type GoalNow = GoalRow & { question: Question | null };
export const isTooOften = (about: About | undefined): boolean => (about?.kind === 'drop' ? isTooOften(about.back.about) : about?.kind === 'left' && about.tooOften === true);

export type Book = ReturnType<typeof bookOf>;

/** When a goal asked and until when it waited; null: it still does. */
interface AskedOnce { at: number; until: number | null; command?: string }
const askedAs = 'asked';
const mostAsked = 200;
export const askedIn = (store: Pick<Store, 'settings'>, goalId: string) => (store.settings.get(goalId, askedAs) ?? []) as AskedOnce[];

/** The only place where the state of a goal is written. */
export function bookOf({ store, now, language }: Ports) {
  function get(goalId: string): GoalNow {
    const goal = store.goals.get(goalId) as GoalNow | null;
    if (!goal) throw new Refused('no-goal', `There is no goal ${goalId}.`);
    return goal;
  }

  function go(goalId: string, state: GoalState, part: { question?: Question; round?: number } = {}): void {
    const at = now();
    const endedAt = state === 'done' || state === 'dropped' ? at : null;
    store.inOne(() => {
      const goal = get(goalId);
      store.goals.change(goalId, { question: null, ...part, state: move(goal.state, state), changedAt: at, endedAt });
      noteAsked(goalId, part.question ?? null, at);
      if (state === 'ready' || endedAt !== null) endCard(store, goal, endedAt !== null, at);
    });
  }

  /** Its question goes with the answer; that there was one, and how long it waited, stays for the page of numbers. */
  function noteAsked(goalId: string, question: Question | null, at: number): void {
    const asked = askedIn(store, goalId);
    const last = asked.at(-1);
    if (!question && last?.until !== null) return;
    const closed = asked.map((one) => (one.until === null ? { ...one, until: at } : one));
    const command = question?.about.kind === 'command' ? { command: question.about.command } : {};
    store.settings.set(goalId, askedAs, (question ? [...closed, { at, until: null, ...command }] : closed).slice(-mostAsked));
  }

  return {
    get,
    go,
    /** The one way that is not in the drawing of a goal: a schedule does it once more, in a new round. */
    again: (goalId: string, part: Pick<GoalRow, 'round' | 'leadChatId' | 'folder' | 'branch' | 'base' | 'cutFrom' | 'capShare'>): void => {
      const at = now();
      store.goals.change(goalId, { ...part, state: 'working', question: null, usedShare: null, roundAt: at, changedAt: at, endedAt: null });
    },
    ask: (goalId: string, question: Omit<Question, 'id'>) => go(goalId, 'needs-you', { question: { id: newId(), ...question } }),
    /** Its agent goes on by itself, or by words from elsewhere: whether it should is no question any more. */
    wake(goalId: string): void {
      const about = get(goalId).question?.about;
      if ((about?.kind === 'left' || about?.kind === 'drop' || about?.kind === 'lost') && !isTooOften(about)) go(goalId, 'working');
    },
    /** For an answer: it belongs to the question the person saw. */
    stillAsks(goalId: string, questionId: string): void {
      const { question } = get(goalId);
      if (question && (question.id ?? '') !== questionId) throw new Refused('goal-moved', wordsIn(language())('goal.asksElse', { question: question.text }));
    },
    stillIn(goalId: string, seen: number): void {
      const { round } = get(goalId);
      if (round !== seen) throw new Refused('goal-moved', wordsIn(language())('goal.inRound', { round }));
    },
    say: () => wordsIn(language()),
    share: (part: number) => shareIn(language(), part),
    /** The goal, if this chat is the one that makes it. */
    ofMaker(goalId: string, chatId: string): GoalNow {
      const goal = get(goalId);
      if (goal.leadChatId !== chatId) throw new Refused('goal-not-yours', 'Only the chat that works on this goal can do that.');
      return goal;
    },
    /** These chats and all their helpers, helpers of helpers too. */
    withHelpers: (chatIds: string[]): Set<string> => new Set(store.chats.family(chatIds)),
  };
}
