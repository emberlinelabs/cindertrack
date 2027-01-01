import type { Permission } from '../../protocol/commands.ts';
import { modeFor, reach } from '../crew/choose.ts';
import { askedBeside } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';

/** What its agent hears after what was said, where it does not remember it: an unfinished turn in there reads like an order. */
export const onlyAnswer = 'The work above goes on elsewhere. Only answer the question that follows, and do not carry that work on.';

/** What a question beside a chat may do: only read, else nothing without asking. Null: its agent has nothing that holds it to that. */
export const besideMode = (now: Permission, has: readonly Permission[]): Permission | null =>
  has.includes('read') ? 'read' : modeFor(reach[now] < reach.ask ? now : 'ask', has);

/** Puts a question beside a chat away as soon as it is answered: also when no page is open that waits for it, and after the core was killed in the middle. */
export function putsBesideAway({ store, chats, now }: { store: Store; chats: Pick<Chats, 'isBusy' | 'queue'>; now(): number }) {
  function look(ids: string[]): void {
    for (const id of ids) {
      const chat = store.chats.get(id);
      if (!chat || chat.archivedAt !== null || chat.background.length > 0 || store.settings.get(id, askedBeside) !== true || chats.isBusy(id)) continue;
      // Asked, and on its way to the agent.
      if (store.outbox.next(id) !== null) continue;
      store.inOne(() => {
        chats.queue.goOnAfterLimit(id, false);
        store.chats.change(id, { archivedAt: now(), unread: false });
      });
    }
  }
  const close = store.onChange((change) => look(change.chats));
  return { look: () => look(store.chats.lines().filter(({ isBeside }) => isBeside).map(({ id }) => id)), close };
}
