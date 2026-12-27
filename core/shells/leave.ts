import { keptFor } from '../../adapters/kept.ts';
import type { Answer as Given } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { takeAnswer } from '../chats/own-ask.ts';
import { refuse } from '../chats/refuse.ts';
import { mayRun } from '../goals/proofs.ts';
import { refusedBy, type Judge } from '../permissions/judge.ts';
import type { Chat } from '../store/chats.ts';
import type { AskRow } from '../store/asks.ts';
import type { Store } from '../store/open.ts';

const askPrefix = 'app:run:';
export const isAboutRun = (askId: string): boolean => askId.startsWith(askPrefix);

export interface LeavePorts {
  store: Store;
  now(): number;
  /** The rules for exactly what was asked that we keep for this agent in this project. */
  kept(projectId: string, adapter: string): string[];
  ruleOn: Judge['ruleOn'];
}

/**
 * Whether the agent of a chat may have a command run for it: only what it could run itself. Where its mode asks, the person is asked with the same card
 * as for a command of its own, and the same "always" holds for both.
 */
export function leaveOn({ store, now, kept, ruleOn }: LeavePorts) {
  /** Resolves with the question once it is answered or over. */
  async function answered(chatId: string, askId: string, gone: AbortSignal): Promise<AskRow | null> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const look = () => { if (store.asks.get(chatId, askId)?.state !== 'open') resolve(); };
    const drop = () => { if (store.asks.get(chatId, askId)?.state === 'open') store.asks.close(chatId, askId, now()); resolve(); };
    const deaf = store.onChange(look);
    gone.addEventListener('abort', drop, { once: true });
    if (gone.aborted) drop();
    try {
      await promise;
      return store.asks.get(chatId, askId);
    } finally {
      deaf();
      gone.removeEventListener('abort', drop);
    }
  }

  return {
    /** Null: it may. Otherwise why not, for the agent. */
    async ask(chat: Chat, command: string, gone: AbortSignal): Promise<string | null> {
      const { id: chatId, projectId, adapter, folder, options: { permission } } = chat;
      if (permission === 'read' || permission === 'plan') return 'This chat only reads and plans, so nothing is run.';
      const rule = ruleOn(chat, command);
      if (rule?.how === 'refuse') return refusedBy(rule.text);
      const agreed = (store.settings.get(projectId, 'agreedCommands') ?? []) as string[];
      const always = keptFor({ kind: 'run', command, folder }, {}, { folder })!;
      // A tab stands outside its fence, and what was agreed to by its words may be another program by now.
      const isFenced = permission === 'fenced';
      if (!rule && !isFenced && (mayRun(command, { adapter, permission, tests: null, agreed }) || kept(projectId, adapter).includes(always.id))) return null;
      const askId = `${askPrefix}${newId()}`;
      const once = { lasts: 'once' as const };
      store.asks.put(chatId, askId, { kind: 'permission', act: { kind: 'run', command, folder }, fields: [], choices: [{ id: 'yes', allows: true, ...once }, ...(rule || isFenced ? [] : [always]), { id: 'no', allows: false, ...once }] }, now());
      const row = await answered(chatId, askId, gone);
      const { answer, ask } = row ?? {};
      if (answer?.kind !== 'choice' || ask?.kind !== 'permission') return 'The person did not answer, so nothing was run.';
      if (ask.choices.find(({ id }) => id === answer.choiceId)?.allows) return null;
      return `The person did not allow this command.${answer.note ? ` Their words: ${answer.note}` : ''}`;
    },
    answer(chatId: string, askId: string, given: Given, by: string): void {
      const ask = store.asks.get(chatId, askId)?.ask;
      if (given.kind !== 'choice' || ask?.kind !== 'permission' || !ask.choices.some(({ id }) => id === given.choiceId)) refuse('wrong-answer', 'This is no answer to that question.');
      store.inOne(() => void takeAnswer(store, chatId, askId, given, by, now()));
    },
    /** What an earlier core asked: whoever waited for it has been told that nobody knows, and asks anew. */
    clear(): void {
      for (const { chatId, askId } of store.asks.listOpen()) if (isAboutRun(askId)) store.asks.close(chatId, askId, now());
    },
  };
}
export type Leave = ReturnType<typeof leaveOn>;
