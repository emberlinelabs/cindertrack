import { z } from 'zod';
import type { Action } from '../../protocol/wire.ts';
import { someOf } from '../goals/landing-words.ts';
import { type Chat, wentBack } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';
import { refuse } from './refuse.ts';
import type { TurnFiles } from './turn-files.ts';

type Of<Type extends Action['type']> = Extract<Action, { type: Type }>;

/** What a chat was before it went back. By `epoch`, `seq`, `adapter` and `folder` the line of the chat knows whether that can still be undone. */
const BeforeSchema = z.object({
  at: z.number(), epoch: z.number(), seq: z.number(), adapter: z.string(), folder: z.string(), turns: z.number(),
  /** The state of the files from before, by its id in the repository. */
  step: z.string().nullable(),
  /** Only where the talk went too: the epoch that keeps what left it, and how the agent took the chat up then. */
  talk: z.object({
    epoch: z.number(), agentSession: z.string().nullable(), resumeFrom: z.object({ agentSession: z.string(), upTo: z.string().nullable() }).nullable(), warmUntil: z.number().nullable(), nativeGoal: z.any(),
  }).nullable(),
  /** The going back before this one, when nothing was said between them. */
  get earlier() { return BeforeSchema.nullable(); },
});
export type Before = z.infer<typeof BeforeSchema>;

export const beforeOf = (store: Store, chatId: string): Before | null => BeforeSchema.nullable().catch(null).parse(store.settings.get(chatId, wentBack));

/** The way again after a going back: open until something new is said in the chat. */
export function wayAgainOn({ store, chats, turnFiles, now }: { store: Store; chats: Pick<Chats, 'alone' | 'isBusy' | 'say'>; turnFiles: Pick<TurnFiles, 'undo' | 'again'>; now(): number }) {
  const canUndo = (chatId: string) => store.chats.lines([chatId])[0]!.wentBack !== undefined;
  const earlierOf = (chatId: string): Before | null => (canUndo(chatId) ? beforeOf(store, chatId) : null);
  const insistOnRest = (chatId: string) => {
    if (chats.isBusy(chatId)) refuse('busy', 'The agent is at work. Stop it first.');
  };

  /** After the chat went back, in the same transaction. `was`: the chat before that, `earlier`: what `beforeOf` said then if it could still be undone. */
  function note(was: Chat, { step, turns, seq, earlier }: { step: string | null; turns: number; /** The last one from before; only where the talk went. */ seq?: number; earlier: Before | null }): void {
    const { id, epoch, adapter, folder, agentSession, resumeFrom, warmUntil, nativeGoal } = was;
    const its = store.chats.get(id)!;
    store.settings.set(id, wentBack, {
      at: Math.max(now(), (earlier?.at ?? 0) + 1), epoch: its.epoch, seq: seq ?? its.seq, adapter, folder, turns, step,
      talk: seq === undefined ? null : { epoch, agentSession, resumeFrom, warmUntil, nativeGoal }, earlier,
    } satisfies Before);
    store.chats.tellAgain(id);
  }

  return {
    note,
    earlierOf,

    /** The files as they were before a message, and the talk stays. */
    async filesBack({ chatId, itemId, agreed }: Of<'files-back'>): Promise<void> {
      await chats.alone(chatId, async () => {
        insistOnRest(chatId);
        const earlier = earlierOf(chatId);
        const { files, step } = await turnFiles.undo(chatId, itemId, agreed);
        if (step === null) return;
        store.inOne(() => {
          note(store.chats.get(chatId)!, { step, turns: 0, earlier });
          const [row] = store.rowsOf(chatId, [itemId]);
          const text = row?.kind === 'words' ? row.body.text.replace(/\s+/g, ' ').trim() : '';
          chats.say(chatId, 'info', (say) => say('chat.onlyFilesBack', { text: text.length > 60 ? `${text.slice(0, 59)}…` : text, files: someOf(say, files) }));
        });
      });
    },

    async undo({ chatId, at, files: withFiles, agreed }: Of<'back-undo'>): Promise<void> {
      await chats.alone(chatId, async (endRunner) => {
        const before = beforeOf(store, chatId);
        // Pressed twice.
        if (before?.at !== at) return;
        insistOnRest(chatId);
        if (!canUndo(chatId)) refuse('moved-on', 'More has come into this chat since you looked, and it would go too. Look at it first.');
        if (withFiles && !agreed) refuse('see-first', 'See first what this does to the files.');
        const { talk, step, seq, earlier } = before;
        if (talk) await endRunner();
        // Before the chat, as on the way back.
        const files = withFiles && step ? await turnFiles.again(chatId, step, agreed!) : [];
        store.inOne(() => {
          const epoch = talk ? store.bringBack(chatId, talk.epoch, seq) : before.epoch;
          if (talk) store.chats.change(chatId, { agentSession: talk.agentSession, resumeFrom: talk.resumeFrom, warmUntil: talk.warmUntil, nativeGoal: talk.nativeGoal ?? null });
          store.settings.set(chatId, wentBack, earlier && { ...earlier, epoch });
          store.chats.tellAgain(chatId);
          if (files.length > 0) chats.say(chatId, 'info', (say) => say('chat.filesAgain', { files: someOf(say, files) }));
        });
      });
    },
  };
}
