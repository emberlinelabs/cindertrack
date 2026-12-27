import type { Action } from '../protocol/wire.ts';
import type { Store } from './store/open.ts';

/**
 * Carries out an act once, by the id it was sent with: a page whose line broke does not know whether it arrived, and sends it again. What was
 * refused has not been done, so it is tried anew. shortcut: a core killed between an act and this note does it twice; goals see that by what
 * the person had before them, messages by their own id.
 */
export function onceOn(store: Store, now: () => number) {
  const running = new Map<string, Promise<void>>();
  return async (id: string, action: Action, work: () => Promise<void>): Promise<void> => {
    if (store.acts.isDone(id)) return;
    const { chatId, goalId, surfaceId } = action as { chatId?: string; goalId?: string; surfaceId?: string };
    const about = chatId ?? goalId ?? surfaceId ?? null;
    const mine = running.get(id) ?? work().then(() => store.acts.done(id, about && store.deleted.has(about) ? null : about, now())).finally(() => running.delete(id));
    running.set(id, mine);
    return mine;
  };
}
