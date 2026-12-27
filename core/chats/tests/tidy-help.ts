// The looking for old chats over a store alone, with a clock that is put ahead by hand.
import type { TestContext } from 'node:test';

import type { Asked } from '../../http.ts';
import type { NewChat } from '../../store/chats.ts';
import { freshStore } from '../../store/tests/help.ts';
import { tidyOn } from '../tidy.ts';
import { handClock, options } from './world.ts';

export function settledStore(t: TestContext) {
  const store = freshStore(t);
  // The one that is there from the beginning has no part in it.
  store.chats.change('c', { pinned: true });
  const { clock, put } = handClock();
  const requests = new Map<string, string>();
  const tidy = tidyOn({ store, clock, news() {}, isBusy: (id) => store.chats.get(id)!.turnId !== null, requestOf: async (_, branch) => ({ state: requests.get(branch) ?? 'open' }) });
  t.after(() => tidy.close());
  const [get, post] = tidy.routes;
  const ask = (body: unknown) => ({ body }) as unknown as Asked;
  return {
    store, tidy, requests,
    clock: { ...clock, pass: put },
    add(id: string, part: Partial<NewChat> = {}): void {
      store.chats.add({ id, projectId: 'p', title: id, adapter: 'scripted', options, folder: '/nowhere', createdAt: 1, ...part });
    },
    away: () => store.chats.lines().filter(({ archivedAt }) => archivedAt !== null).map(({ id }) => id).sort(),
    told: () => ((get!.run(ask(null), null as never) as { body: { chats: { id: string }[] } }).body.chats.map(({ id }) => id).sort()),
    back: (is: boolean) => void post!.run(ask({ back: is }), null as never),
  };
}
