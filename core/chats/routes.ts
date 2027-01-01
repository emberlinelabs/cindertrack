import { Refused } from '../goals/states.ts';
import type { createAgents } from '../agents.ts';
import type { Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import type { issuesOn } from './issues.ts';
import type { Names } from './names.ts';
import type { TurnFiles } from './turn-files.ts';

/** What is refused to a person over the live line is refused in the same words here. */
export async function orRefusal<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused) throw new Refusal(error.code.startsWith('no-') ? 404 : 409, error.code, error.text);
    throw error;
  }
}

const refuseRoute = (): never => { throw new Refusal(404, 'no-chat', 'There is no such chat.'); };

export function chatRoutes({ store, turnFiles, issues, names, services }: { store: Store; services: { agents: Pick<ReturnType<typeof createAgents>, 'copyOf'> }; turnFiles: Pick<TurnFiles, 'plan' | 'planAgain'>; issues: ReturnType<typeof issuesOn>; names: Pick<Names, 'again'> }): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/chats/:id/undo/:message',
      for: 'device',
      run: async ({ params }) => ({ body: await orRefusal(() => turnFiles.plan(params.id!, params.message!)) }),
    },
    /** What undoing the last going back would do to the files. */
    { method: 'GET', path: '/api/chats/:id/undone', for: 'device', run: async ({ params }) => ({ body: await orRefusal(() => turnFiles.planAgain(params.id!)) }) },
    /** Somebody looks at this chat: its issue is read again, if that was long ago. What comes of it stands in the line of the chat. */
    { method: 'POST', path: '/api/chats/:id/issue', for: 'device', run: async ({ params }) => { void issues.look(params.id!); return { body: {} }; } },
    {
      method: 'GET', path: '/api/chats/:id/session', for: 'device',
      async run({ params }) {
        const chat = store.chats.get(params.id!) ?? refuseRoute();
        const { agentSession, resumeFrom } = chat;
        // Where the chat went back, the agent's own session holds what left it until the next turn.
        return { body: { session: resumeFrom?.agentSession ?? agentSession, hasMore: Boolean(resumeFrom?.upTo), copy: await orRefusal(() => services.agents.copyOf(chat)) } };
      },
    },
    { method: 'POST', path: '/api/chats/:id/name-anew', for: 'device', run: async ({ params }) => ({ body: { title: await orRefusal(() => names.again(params.id!)) } }) },
  ];
}
