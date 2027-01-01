import type { Fence, Permission } from '../../protocol/commands.ts';
import { modeFor, reach } from '../crew/choose.ts';
import { askedBeside, type Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';

/** What its agent hears after what was said, where it does not remember it: an unfinished turn in there reads like an order. */
export const onlyAnswer = 'The work above goes on elsewhere. Only answer the question that follows, and do not carry that work on.';

/**
 * What a question beside a chat may do: only read, else nothing without asking. Beside one behind a fence it stands behind that fence, where it can only
 * read as well (`onlyReading`): no other mode has one. Null: its agent has nothing that holds it to that.
 */
export const besideMode = (now: Permission, has: readonly Permission[]): Permission | null =>
  now === 'fenced' ? now : has.includes('read') ? 'read' : modeFor(reach[now] < reach.ask ? now : 'ask', has);

const isBeside = (store: Store, chatId: string): boolean => store.settings.get(chatId, askedBeside) === true;
/** Whether this chat, or one it works for, only answers a question beside another: what it may not do no helper does for it. */
export function standsBeside(store: Store, chatId: string): boolean {
  for (let id: string | null = chatId; id !== null; id = store.chats.get(id)?.parentChatId ?? null) if (isBeside(store, id)) return true;
  return false;
}
/** The same fence, in which nothing can be written but in `own`, the folder of the chat's files, and for a moment. What was open stays to be read. */
export function onlyReading({ write, closed, shown, ...fence }: Fence, own: string): Fence {
  const open = write.filter((one) => one === own || one === fence.cache);
  const shut = write.filter((one) => !open.includes(one));
  return { ...fence, write: open, closed: [...closed, ...shut], shown: [...shown, ...shut] };
}

/** An older page does not say that its first question is one. It comes right behind the branch, to which nobody has written yet. */
const firstWithin = 60_000;
export const isFirstAsked = ({ archivedAt, runId, createdAt }: Chat, now: number): boolean => archivedAt !== null && runId === null && now - createdAt < firstWithin;

/** Somebody goes on in it as in any chat. Its fence opens again with its next process, which is told so. */
export function becomesOwn(store: Store, chatId: string): void {
  if (!isBeside(store, chatId)) return;
  store.inOne(() => {
    const { options, runOver } = store.chats.get(chatId)!;
    store.settings.set(chatId, askedBeside, null);
    if (options.permission === 'fenced') {
      store.settings.set(chatId, 'fence-told', null);
      store.chats.change(chatId, { runStale: !runOver });
    }
    store.chats.tellAgain(chatId);
  });
}

/** Puts a question beside a chat away as soon as it is answered: also when no page is open that waits for it, and after the core was killed in the middle. */
export function putsBesideAway({ store, chats, now }: { store: Store; chats: Pick<Chats, 'isBusy'>; now(): number }) {
  function look(ids: string[]): void {
    for (const id of ids) {
      const chat = store.chats.get(id);
      if (!chat || chat.archivedAt !== null || chat.background.length > 0 || !isBeside(store, id) || chats.isBusy(id)) continue;
      // One that waits, for its turn, behind a Stop or for the plan, is not answered.
      if (chat.goesOnAt !== null || store.chats.lines([id])[0]!.queue.length > 0) continue;
      store.chats.change(id, { archivedAt: now(), unread: false });
    }
  }
  const close = store.onChange((change) => look(change.chats));
  return { look: () => look(store.chats.lines().filter((line) => line.isBeside).map(({ id }) => id)), close };
}
