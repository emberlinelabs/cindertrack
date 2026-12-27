import { Readable } from 'node:stream';

import type { Answered } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { ApiKey } from '../store/api.ts';
import type { ApiChats } from './chats.ts';
import type { ApiGoals } from './goals.ts';
import type { Keys } from './keys.ts';

/** So many answers of one key may stay open at once. */
const mostOpen = 20;

/** Lines of server-sent events; a dot of nothing now and then keeps whoever stands between from cutting the line. */
export const quiet = ': \n\n';

/** Answers that go on until something is over, or the key that asked. */
export function createStreams(keys: Pick<Keys, 'life'>) {
  const open = new Map<string, number>();
  return {
    /** `lines` is given what ends it: nobody listens any more, or the key is over. */
    answer(key: ApiKey, gone: AbortSignal, lines: (gone: AbortSignal) => AsyncIterable<string>): Answered {
      const count = open.get(key.id) ?? 0;
      if (count >= mostOpen) throw new Refusal(429, 'too-many-streams', `This key listens ${mostOpen} times already.`);
      open.set(key.id, count + 1);
      const body = Readable.from(lines(AbortSignal.any([gone, keys.life(key.id)])));
      body.once('close', () => open.set(key.id, open.get(key.id)! - 1));
      return { headers: { 'content-type': 'text/event-stream' }, body };
    },
  };
}
export type Streams = ReturnType<typeof createStreams>;

/** A goal as it changes. The numbers are those of the store: they go on after any break, also one of the core itself. */
export async function* eventLines(goals: Pick<ApiGoals, 'follow'>, goalId: string, after: number, gone: AbortSignal): AsyncGenerator<string> {
  // At once, so that who asks knows that it is heard.
  yield quiet;
  for await (const event of goals.follow(goalId, after, gone)) yield event ? `id: ${event.id}\nevent: goal\ndata: ${event.body}\n\n` : quiet;
}

/** A chat, until it rests. The number is that of the last row told: with it whoever broke off goes on. */
export async function* chatLines(chats: Pick<ApiChats, 'follow'>, ...given: Parameters<ApiChats['follow']>): AsyncGenerator<string> {
  yield quiet;
  for await (const one of chats.follow(...given)) yield one ? `${one.id === null ? '' : `id: ${one.id}\n`}event: ${one.event}\ndata: ${JSON.stringify(one.body)}\n\n` : quiet;
}
