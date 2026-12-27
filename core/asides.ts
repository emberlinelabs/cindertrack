import { AsideWishSchema, type Aside } from '../protocol/services.ts';
import { newId } from '../protocol/ids.ts';
import type { Topic } from '../protocol/wire.ts';
import type { Files } from './chats/files.ts';
import { Refused } from './goals/states.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

const most = 20;

/** Drafts put aside, for any chat of their project to take up again. Taking one is once: on the second device it is gone. */
export function asidesOn({ store, files, now, news }: { store: Store; files: Files; now(): number; news(...topics: Topic[]): void }): Route[] {
  return [
    {
      method: 'GET', path: '/api/asides', for: 'device',
      run: ({ query }) => ({ body: { asides: store.asides.list(query.get('project') ?? '') } }),
    },
    {
      method: 'POST', path: '/api/asides', for: 'device', takes: 4 * 1024 * 1024,
      run({ body }) {
        const { projectId, text, files: given } = check(AsideWishSchema, body);
        if (!text.trim() && given.length === 0) throw new Refusal(400, 'empty', 'There is nothing in this draft.');
        if (store.asides.list(projectId).length >= most) throw new Refusal(409, 'too-many', `${most} drafts are put aside already. Take one of them up first.`);
        const id = newId();
        try {
          // In a folder of their own: the chat they were written in may go.
          const aside: Aside = { id, projectId, text, files: files.take(id, given), at: now() };
          store.asides.add(aside);
        } catch (error) {
          throw error instanceof Refused ? new Refusal(400, error.code, error.message) : error;
        }
        news('asides');
        return { body: { id } };
      },
    },
    {
      method: 'POST', path: '/api/asides/:id/take', for: 'device',
      run({ params }) {
        const aside = store.asides.take(params.id!);
        if (!aside) throw new Refusal(404, 'not-found', 'This draft was taken up already.');
        news('asides');
        return { body: aside };
      },
    },
  ];
}
