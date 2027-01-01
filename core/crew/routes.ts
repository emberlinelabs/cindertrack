import { z } from 'zod';

import { check, type Route } from '../http.ts';
import { Refused } from '../goals/states.ts';
import { Refusal } from '../refusal.ts';
import type { End } from '../store/helpers.ts';
import type { Store } from '../store/open.ts';
import type { Crew } from './crew.ts';
import { leftIn } from './folders.ts';

const RemoveSchema = z.object({ agreed: z.string().optional() }).default({});

/** What a screen shows of the helpers of a chat beyond their lines. */
export function helperRoutes({ store, crew }: { store: Store; crew: Pick<Crew, 'goOn' | 'stopAll' | 'removeFolder'> }): Route[] {
  const chatOf = (id: string) => store.chats.get(id) ?? refuse();
  return [
    {
      method: 'GET',
      path: '/api/chats/:id/helpers',
      for: 'device',
      async run({ params }) {
        const chat = chatOf(params.id!);
        const helpers = await Promise.all(store.helpers.ofParent(chat.id).map(async ({ id, task, ownFolder, made, askedIn }) => {
          const last = store.helpers.lastEnd(id)?.body as End | undefined;
          return { id, task, ownFolder, byPerson: askedIn === null, last: last ?? null, left: ownFolder && made?.folder ? await leftIn(made) : null };
        }));
        return { body: { helpers } };
      },
    },
    {
      method: 'POST',
      path: '/api/chats/:id/helpers/stop',
      for: 'device',
      run({ params }) {
        crew.stopAll(chatOf(params.id!).id);
        return {};
      },
    },
    {
      method: 'POST',
      path: '/api/helpers/:id/go-on',
      for: 'device',
      async run({ params }) {
        await crew.goOn(params.id!).catch(refusal);
        return {};
      },
    },
    {
      method: 'POST',
      path: '/api/helpers/:id/remove-folder',
      for: 'device',
      async run({ params, body }) {
        const { agreed } = check(RemoveSchema, body);
        return { body: await crew.removeFolder(params.id!, agreed).catch(refusal) };
      },
    },
  ];
}

function refusal(error: unknown): never {
  if (error instanceof Refused) throw new Refusal(error.code === 'no-chat' ? 404 : 409, error.code, error.text);
  throw error;
}

function refuse(): never {
  throw new Refusal(404, 'not-found', 'There is no such chat.');
}
