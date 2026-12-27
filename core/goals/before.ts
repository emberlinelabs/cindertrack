import path from 'node:path';

import { z } from 'zod';

import type { Act, Answer, Ask } from '../../protocol/events.ts';
import type { Goal } from '../../protocol/goals.ts';
import { newId } from '../../protocol/ids.ts';
import { order } from '../../protocol/orders.ts';
import { visible } from '../../protocol/visible.ts';
import { takeAnswer } from '../chats/own-ask.ts';
import { refuse } from '../chats/refuse.ts';
import { beginningOf } from '../permissions/beginning.ts';
import type { Store } from '../store/open.ts';
import type { Book, Ports } from './book.ts';

/** What an agent can foresee when it opens a goal. */
export const BeforeSchema = z.strictObject({
  commands: z.array(z.string().trim().min(1).max(4000)).max(8).default([]),
  questions: z.array(z.strictObject({
    question: z.string().trim().min(1).max(20_000),
    options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
    recommend: z.number().int().nonnegative(),
  }).refine(({ options, recommend }) => recommend < options.length, 'recommend has to be the index of one of the options')).max(3).default([]),
});
export type Before = z.infer<typeof BeforeSchema>;

const askPrefix = 'app:before:';
export const isAboutBefore = (askId: string): boolean => askId.startsWith(askPrefix);

/** So long the agent waits for the person, who was there a moment ago. */
const patience = 10 * 60_000;

/** The card of a goal, in a row of its settings: how it stands, and what of it holds. */
interface Card extends Before {
  askId: string;
  /** `begun`: nobody answered in time. An answer still changes it. */
  state: 'open' | 'begun' | 'over';
  /** The commands the person ticked. */
  allowed: string[];
  /** The call of the agent waits for the answer, as far as anybody knows. */
  waits: boolean;
  /** What it is told; kept to the end of the turn, for a core that is killed while it hands it over. */
  text: string | null;
}
const keptAs = 'beginning';
const cardOf = (store: Store, goalId: string) => store.settings.get(goalId, keptAs) as Card | null;

/** To be called where the state of a goal is written: nobody has to answer any more once it is ready, and what was allowed ends with it. */
export function endCard(store: Store, goal: { id: string; leadChatId: string }, isOver: boolean, at: number): void {
  const card = cardOf(store, goal.id);
  if (!card) return;
  if (card.state !== 'over') store.asks.close(goal.leadChatId, card.askId, at);
  store.settings.set(goal.id, keptAs, isOver ? null : { ...card, state: 'over' });
}

export type Decided = NonNullable<Goal['decided']>[number];
const decidedAs = 'decided';
/** What was decided without the person, in a row of the settings of the goal. */
export const decidedIn = (store: Store, goalId: string) => (store.settings.get(goalId, decidedAs) ?? []) as Decided[];
export const keepDecided = (store: Store, goalId: string, decided: Decided[]): void => store.settings.set(goalId, decidedAs, decided.length > 0 ? decided : null);

export interface BeforePorts extends Ports {
  drop(goalId: string): void;
}

/** The one card before a goal begins: the commands its agent will need and what it wants to know, asked while the person is still there. */
export function beforeOn(ports: BeforePorts, book: Book) {
  const { store, now, at = () => () => {}, send, mayGoOn, pause, ruleOn = () => null } = ports;
  /** Calls that wait in this core, by goal. */
  const waiting = new Map<string, Set<() => void>>();
  const alarms = new Map<string, () => void>();
  let isClosed = false;

  const keep = (goalId: string, card: Card | null) => store.settings.set(goalId, keptAs, card);
  const wake = (goalId: string) => { for (const look of [...(waiting.get(goalId) ?? [])]) look(); };

  /** What the agent of this chat would be asked about. In a mode that never asks, or never runs, a yes would mean nothing or too much. */
  function asked(chatId: string, commands: string[]): string[] {
    const chat = store.chats.get(chatId)!;
    return ['ask', 'edits', 'auto'].includes(chat.options.permission) ? [...new Set(commands)].filter((command) => !ruleOn(chat, command)) : [];
  }

  function put(goalId: string, chatId: string, before: Before): boolean {
    const { questions } = before;
    const commands = asked(chatId, before.commands);
    if (commands.length + questions.length === 0) return false;
    const say = book.say();
    const beginsAt = now() + patience;
    const options = (labels: string[]) => labels.map((label, index) => ({ id: String(index), label }));
    const ask: Ask = {
      kind: 'question', from: 'app', beginsAt,
      questions: [
        ...(commands.length > 0 ? [{ id: 'commands', text: say('goal.begin.commands'), options: options(commands), many: true, free: false, commands: true as const, suggests: commands.flatMap((command, index) => (isPlain(command) ? [String(index)] : [])) }] : []),
        ...questions.map(({ question, options: labels, recommend }, index) => ({ id: `q${index}`, text: question, options: options(labels), many: false, free: false, suggests: [String(recommend)] })),
        { id: 'go', text: say('goal.begin.go', { title: book.get(goalId).title }), options: [{ id: 'yes', label: say('goal.begin.yes') }, { id: 'no', label: say('goal.begin.no') }], many: false, free: false },
      ],
    };
    const askId = `${askPrefix}${newId()}`;
    store.inOne(() => {
      store.asks.put(chatId, askId, ask, now());
      keep(goalId, { askId, commands, questions, state: 'open', allowed: [], waits: true, text: null });
    });
    arm(goalId, beginsAt);
    return true;
  }

  function arm(goalId: string, beginsAt: number): void {
    alarms.get(goalId)?.();
    alarms.set(goalId, at(beginsAt, () => {
      alarms.delete(goalId);
      if (!isClosed) begin(goalId);
    }));
  }

  /** To the call that waits; where none does, as a message. */
  function tell(goalId: string, card: Card, text: string): void {
    const { leadChatId, title } = book.get(goalId);
    if (card.waits) return keep(goalId, { ...card, text });
    keep(goalId, { ...card, text: null });
    send(leadChatId, order(card.state === 'begun' ? 'beganAlone' : 'before', { title, more: text }));
  }

  /** Nobody has answered: what the agent recommends counts, and no command is allowed by that. */
  function begin(goalId: string): void {
    const card = cardOf(store, goalId);
    // Taken back with what was said in the chat, it is asked no more.
    if (card?.state !== 'open' || store.asks.get(book.get(goalId).leadChatId, card.askId)?.state !== 'open') return;
    const { commands, questions, askId } = card;
    store.inOne(() => {
      keepDecided(store, goalId, [...decidedIn(store, goalId), ...questions.map(({ question, options, recommend }, index) => ({ id: `${askId}:${index}`, question, options, answer: options[recommend]!, at: now() }))]);
      tell(goalId, { ...card, state: 'begun' }, [
        'Go on with what you recommend: the person did not answer in time.',
        ...(commands.length > 0 ? [`Not allowed by that: ${commands.join(', ')}.`] : []),
        'If the person answers later, it comes as a message.',
      ].join(' '));
    });
    wake(goalId);
  }

  function answer(chatId: string, askId: string, given: Answer, by: string): void {
    const goalId = goalsOf(chatId).find((id) => cardOf(store, id)?.askId === askId);
    const card = goalId === undefined ? null : cardOf(store, goalId);
    if (given.kind !== 'replies') refuse('wrong-answer', 'This is no answer to that question.');
    // Over: then the store says who was first.
    if (!goalId || !card || card.state === 'over') return void store.inOne(() => takeAnswer(store, chatId, askId, given, by, now()));
    const picked = (id: string) => given.replies[id]?.options ?? [];
    const { commands, questions, state } = card;
    const allowed = picked('commands').map((id) => commands[Number(id)]);
    const chosen = questions.map(({ options, recommend }, index) => { const [id] = picked(`q${index}`); return id === undefined ? options[recommend] : options[Number(id)]; });
    const go = picked('go')[0];
    if ([...allowed, ...chosen].includes(undefined) || (go !== 'yes' && go !== 'no')) refuse('wrong-answer', 'This is no answer to that question.');
    store.inOne(() => {
      if (!card.waits) mayGoOn(chatId);
      if (!takeAnswer(store, chatId, askId, given, by, now())) return;
      const over: Card = { ...card, state: 'over', text: null };
      if (go === 'no') {
        ports.drop(goalId);
        // A call that waits still has to hear of it, though the goal is over.
        if (card.waits) keep(goalId, { ...over, text: 'The person does not want this to begin, so the goal is dropped. Do none of it and end your turn.' });
        else if (store.chats.get(chatId)!.turnId) pause(chatId, 'after-act');
        return;
      }
      over.allowed = allowed as string[];
      const words = [
        ...(over.allowed.length > 0 ? [`Allowed for this goal: ${over.allowed.join(', ')}.`] : []),
        ...(over.allowed.length < commands.length ? [`Not allowed: ${commands.filter((command) => !over.allowed.includes(command)).join(', ')}.`] : []),
        ...questions.map(({ question }, index) => `"${question}": ${chosen[index]}.`),
      ].join(' ');
      keepDecided(store, goalId, decidedIn(store, goalId).filter(({ id }) => !id.startsWith(`${askId}:`)));
      // It went on with its own choice: only another one is news, or a yes to a command it may have stopped at.
      const isNews = questions.some(({ options, recommend }, index) => options[recommend] !== chosen[index]) || (over.allowed.length > 0 && store.chats.get(chatId)!.turnId === null);
      if (state === 'open' || card.waits || isNews) tell(goalId, over, words);
      else keep(goalId, over);
    });
    wake(goalId);
  }

  const goalsOf = (chatId: string) => [...new Set(store.goalChats.ofChat(chatId).filter(({ role }) => role === 'maker').map(({ goalId }) => goalId))];

  return {
    /** False: nothing of it has to be asked. */
    put,
    answer,
    /** The goal whose card a call of this chat can wait for; null: none. `isAgain`: it is the call that an earlier core was asked, and may not have answered. */
    pendingIn(chatId: string, isAgain = false): string | null {
      return goalsOf(chatId).find((id) => { const card = cardOf(store, id); return card !== null && (card.state === 'open' || (card.text !== null && (card.waits || isAgain))); }) ?? null;
    },
    /** What the person said, once they have, or time has. Null, after `gone`: nobody hears it any more, and it comes as a message. */
    async heard(goalId: string, gone: AbortSignal): Promise<string | null> {
      const { promise, resolve } = Promise.withResolvers<string | null>();
      const look = () => {
        const card = cardOf(store, goalId);
        if (!card?.text) return;
        keep(goalId, { ...card, waits: false });
        resolve(card.text);
      };
      const leave = () => {
        // The core closes: the call goes on, and the next core is asked again.
        if (!isClosed) {
          const card = cardOf(store, goalId);
          if (card?.waits && card.text === null) keep(goalId, { ...card, waits: false });
        }
        resolve(null);
      };
      const card = cardOf(store, goalId);
      if (card && !card.waits && card.text === null) keep(goalId, { ...card, waits: true });
      const all = waiting.get(goalId) ?? new Set();
      waiting.set(goalId, all.add(look));
      gone.addEventListener('abort', leave, { once: true });
      if (gone.aborted) leave();
      look();
      try {
        return await promise;
      } finally {
        all.delete(look);
        gone.removeEventListener('abort', leave);
      }
    },
    /** The turn of this chat is over, and with it every call. What none has taken along goes as a message. */
    turnOver(chatId: string): void {
      for (const goalId of goalsOf(chatId)) {
        const card = cardOf(store, goalId);
        if (!card || (!card.waits && card.text === null)) continue;
        store.inOne(() => {
          if (book.get(goalId).endedAt !== null) return keep(goalId, null);
          if (card.waits && card.text !== null) return tell(goalId, { ...card, waits: false }, card.text);
          keep(goalId, { ...card, waits: false, text: null });
        });
      }
    },
    /** The person allowed exactly this for the goal, and nothing said since takes it back. */
    mayRun(goalId: string, command: string): boolean {
      const goal = store.goals.get(goalId);
      return goal?.endedAt === null && (cardOf(store, goalId)?.allowed.includes(command) ?? false) && asked(goal.leadChatId, [command]).length > 0;
    },
    /** The same for what the agent of this chat asks to do itself. */
    allows(chatId: string, act: Act): boolean {
      if (act.kind !== 'run') return false;
      const { folder } = store.chats.get(chatId)!;
      return store.goals.openOf([chatId]).some((goal) => goal.leadChatId === chatId && path.resolve(folder, act.folder ?? '') === path.resolve(goal.folder) && this.mayRun(goal.id, act.command));
    },
    /** After a start: cards that are still open. */
    resume(): void {
      for (const { chatId, askId, ask } of store.asks.listOpen()) {
        const goalId = isAboutBefore(askId) && ask.kind === 'question' && ask.beginsAt !== undefined ? goalsOf(chatId).find((id) => cardOf(store, id)?.askId === askId) : undefined;
        if (goalId && ask.kind === 'question') arm(goalId, ask.beginsAt!);
      }
    },
    close(): void {
      isClosed = true;
      for (const callOff of alarms.values()) callOff();
    },
  };
}

/** Ticked beforehand is only what a rule could be offered for, and what shows all it is. */
const isPlain = (command: string): boolean => beginningOf(command) !== null && visible(command) === command;
