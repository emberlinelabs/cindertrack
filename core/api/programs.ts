import type { Route } from '../http.ts';
import { agUiOver } from './ag-ui.ts';
import { createApiChats, type ChatPorts } from './chats.ts';
import { createStreams } from './events.ts';
import { createApiGoals, type GoalPorts } from './goals.ts';
import { createKeys } from './keys.ts';
import { createRepositories } from './repositories.ts';
import { keyRoutes, outsideRoutes } from './routes.ts';

export type Programs = ReturnType<typeof createPrograms>;

/** The way in for programs outside: a key begins goals and chats in the places it names, asks about them, and lands or stops them. See `docs/api.md`. */
export function createPrograms({ home, projects, mark, spentBy, ...ports }: { mark?: string } & Pick<ChatPorts, 'spentBy'> & Omit<GoalPorts, 'keys' | 'repositories' | 'chats'> & Pick<Parameters<typeof createRepositories>[0], 'home' | 'projects'>) {
  const { store, settings, clock } = ports;
  const keys = createKeys({ store, clock, mark });
  const goals = createApiGoals({ ...ports, keys, repositories: createRepositories({ home, projects, settings }), chats: { atWork: (key) => chats.atWork(key), share: (key) => chats.share(key) } });
  const chats = createApiChats({ ...ports, keys, goals, spentBy });
  const parts = { keys, goals, chats, streams: createStreams(keys), agUi: agUiOver({ store, goals }) };
  const routes: Route[] = [...keyRoutes(parts), ...outsideRoutes(parts)];
  return {
    keys,
    goals,
    routes,
    heard: chats.heard,
    /** Whether this agent may help in a chat. In one that a key with a budget began it may not where nobody can tell what it uses: that budget would hold nothing. */
    mayHelp(chatId: string, adapter: string): boolean {
      const key = keys.get(chats.keyIdOf(chatId) ?? store.api.goals.ofChat(chatId)?.keyId ?? '');
      return !key || goals.isMetered(key, { id: adapter });
    },
    start(): void {
      chats.start();
      goals.start();
    },
    close(): void {
      chats.close();
      goals.close();
      keys.close();
    },
  };
}
