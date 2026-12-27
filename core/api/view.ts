import type { GoalState, Proof } from '../../protocol/goals.ts';
import type { Landed } from '../../protocol/landing.ts';
import { newId } from '../../protocol/ids.ts';
import type { Action } from '../../protocol/wire.ts';
import type { GoalNow } from '../goals/book.ts';
import { plain } from '../plain.ts';
import { Refusal } from '../refusal.ts';
import type { ApiGoal, ApiKey } from '../store/api.ts';
import type { Store } from '../store/open.ts';

/** What a program outside is told of a goal. It hears of nothing else in the project, and of no path on this computer. */
export interface View {
  goalId: string;
  title: string;
  state: GoalState;
  /** `person`: an answer of the key does not count, only one in CinderTrack itself. */
  question: { id: string; text: string; options: string[]; for: 'you' | 'person'; until: string | null } | null;
  proofs: (Pick<Proof, 'kind' | 'ok' | 'old' | 'round' | 'value' | 'target'> & { text?: string })[];
  /** Share of the plan's week, from 0 to 1. */
  used: number | null;
  branch: string | null;
  commit: string | null;
  /** `opened` false: the address leads to the page where a person opens it. */
  pullRequest: { address: string; opened: boolean } | null;
  /** Why it was stopped without anybody dropping it. */
  why: string | null;
}

/** What waits for an answer, and what an answer does. */
export interface Open {
  id: string;
  text: string;
  options: string[];
  isForPerson: boolean;
  since: number;
  act(text: string): Action;
}

export const isOver = (state: GoalState) => state === 'done' || state === 'dropped';

/**
 * A program may have put together what comes here from anything. Agents take some beginnings for commands of their own, and "@path" for a file
 * that is to be read in: here both are only words.
 */
export function asWords(text: string): string {
  const quoted = text.replace(/(?<![\w`])@(\S+)/g, '`@$1`');
  return /^\s*[/!]/.test(quoted) ? `Word for word:\n\n${quoted}` : quoted;
}

/** What the agent of a chat asks, null when it asks nothing. */
export function askIn(store: Store, chatId: string): Open | null {
  const asked = store.asks.listOpen().find((one) => one.chatId === chatId);
  if (!asked) return null;
  const { ask, askId, askedAt } = asked;
  const [only, ...others] = ask.kind === 'question' ? ask.questions : [];
  const common = { id: `ask-${askId}`, since: askedAt };
  // What the app asks by itself lets the agent do or spend more than the key was given: other agents, paid credits, words to a chat that may do more.
  const isOurs = ask.kind === 'question' && ask.from === 'app';
  if (!only || others.length > 0 || only.secret || isOurs) {
    const what = isOurs ? 'CinderTrack asks whether the agent may do more' : ask.kind === 'permission' ? 'The agent waits for a permission' : 'The agent asks something';
    return { ...common, text: `${what}. Only the person can answer it, in CinderTrack.`, options: [], isForPerson: true, act: refuse };
  }
  return {
    ...common, text: only.text, options: only.options.map(({ label }) => label), isForPerson: false,
    act(text) {
      const option = only.options.find(({ label }) => label === text);
      if (!option && !only.free) throw new Refusal(400, 'wrong-answer', `This question takes one of its options: ${only.options.map(({ label }) => `"${label}"`).join(', ')}.`);
      const reply = option ? { options: [option.id] } : { options: [], text: asWords(text) };
      return { type: 'answer', chatId, askId, answer: { kind: 'replies', replies: { [only.id]: reply } } };
    },
  };
}

/** The goal's own question, else one its agent asks in the chat, else that the agent rests and the goal will not ask by itself. */
export function openOf(store: Store, { id: goalId, chatId, at }: ApiGoal): Open | null {
  const goal = store.goals.get(goalId) as GoalNow | null;
  if (!goal || (goal.state !== 'working' && goal.state !== 'needs-you')) return null;
  if (goal.question) {
    const { id: questionId = '', text, options, about } = goal.question;
    return {
      id: `goal-${goal.changedAt}`, text, options, since: goal.changedAt,
      // To let a command run for ever, more of the plan be used, files over 50 MB go in, or something land beside the work of others is more than the key was given.
      isForPerson: about.kind === 'command' || about.kind === 'cap'
        || (about.kind === 'landing' && (['working', 'rule', 'key'].includes(about.why.kind) || (about.why.kind === 'dirty' && about.why.why === 'large'))),
      act: (answer) => ({ type: 'goal-answer', goalId, questionId, text: options.includes(answer) ? answer : asWords(answer) }),
    };
  }
  const asked = askIn(store, chatId);
  if (asked) return asked;
  const [line] = store.chats.lines([chatId]);
  const isResting = line && !['working', 'asking'].includes(line.state) && line.background.length === 0 && (line.queue.length === 0 || line.queueHeld);
  const { goesOnAt, archivedAt, runId } = store.chats.get(chatId)!;
  if (!isResting || store.outbox.awaitsTurn(chatId) || goesOnAt !== null) return null;
  // Their end comes to it as a message.
  if (store.helpers.ofParent(chatId).some((helper) => helper.state !== 'ended')) return null;
  const last = store.api.lastTurn(chatId);
  // Not begun yet; or in a moment the core reminds the agent, or the goal itself asks (`goals/left.ts`, which leaves alone what is put away or has only a screen).
  if (line.queue.length === 0 && (!last || (archivedAt === null && runId !== null))) return null;
  const how = !last ? 'The agent could not be started.' : last.body.how === 'failed' ? `The agent stopped: ${last.body.error?.text ?? 'it did not say why'}` : 'The agent ended its turn, but it has not said that the goal is ready.';
  return {
    id: `rest-${last?.itemId ?? 'none'}`, text: `${how} How should it go on?`, options: ['Go on'], isForPerson: false, since: last?.body.endedAt ?? at,
    act: (text) => ({ type: 'send', chatId, message: { id: newId(), text: asWords(text), files: [] } }),
  };
}

const refuse = (): never => {
  throw new Refusal(409, 'not-yours', 'Only the person can answer this, in CinderTrack itself.');
};

export const untilOf = ({ since }: Open, key: ApiKey | null): number | null => key && since + key.waitMinutes * 60_000;

/** `whole`: with what each proof printed. */
export function viewOf(store: Store, row: ApiGoal, key: ApiKey | null, whole: boolean): View {
  const goal = store.goals.get(row.id) as GoalNow | null;
  const open = openOf(store, row);
  const until = open && untilOf(open, key);
  const landed = store.settings.get(row.id, 'landed') as Landed | null;
  const state = goal ? (open ? 'needs-you' : goal.state) : row.state === 'failed' ? 'dropped' : 'working';
  return {
    goalId: row.id,
    title: goal?.title ?? titleOf(row.wanted.wish),
    state,
    question: open && { id: open.id, text: open.text, options: open.options, for: open.isForPerson ? 'person' : 'you', until: until === null ? null : new Date(until).toISOString() },
    proofs: store.proofs.ofGoal(row.id).map(({ kind, ok, old, round, value, target, text }) => ({ kind, ok, old, round, ...(value !== undefined && { value }), ...(target !== undefined && { target }), ...(whole && { text }) })),
    used: goal?.usedShare == null ? null : Number(goal.usedShare.toFixed(4)),
    branch: goal?.branch ?? null,
    commit: landed?.commit ?? null,
    pullRequest: landed?.request?.address ? { address: landed.request.address, opened: landed.request.opened } : null,
    why: isOver(state) ? row.why : null,
  };
}

export const titleOf = (wish: string): string => plain(wish, 80);
