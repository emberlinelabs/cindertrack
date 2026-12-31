import { hostname, homedir } from 'node:os';

import type { AgentEvent } from '../protocol/events.ts';
import type { Accounts } from './accounts.ts';
import type { House } from '../protocol/services.ts';
import type { Topic } from '../protocol/wire.ts';
import { createAgents, type AgentsPorts } from './agents.ts';
import { ownCardsIn } from './cards/cards.ts';
import { findInRoutes } from './chats/find-in.ts';
import { groundsOfOwner, type Grounds } from './files/grounds.ts';
import { findRoutes } from './find.ts';
import { isGitHere } from './git/run.ts';
import type { Route } from './http.ts';
import type { ReadSoFar } from '../protocol/outside.ts';
import { createPlan } from './plan.ts';
import { createClones } from './projects/clones.ts';
import { createProjects } from './projects/projects.ts';
import { projectRoutes } from './projects/routes.ts';
import type { Settings } from './settings.ts';
import { settingTable } from './setting-table.ts';
import { skillRoutes } from './skills/routes.ts';
import type { Shelf } from './skills/shelf.ts';
import type { Store } from './store/open.ts';
import { version } from './version.ts';

const systems: Record<string, House['computer']['system']> = { darwin: 'mac', linux: 'linux', win32: 'windows' };

export interface ServicesPorts extends Pick<AgentsPorts, 'environment' | 'newPlaces' | 'letsLoad' | 'onlyAsk' | 'adapters' | 'limitMs' | 'tryMs'> {
  store: Store;
  settings: Settings;
  shelf: Shelf;
  /** The folder with our own data. */
  home: string;
  /** The folders this core may open; left out, those of an owner. */
  grounds?: Grounds;
  /** Several accounts of the person with one agent. */
  accounts?: Accounts;
  /** Of an invited person. */
  guest?: House['guest'];
  /** Who sits here (`HouseSchema`). */
  person?: string | undefined;
  now(): number;
  /** How many chats from outside the search knows the words of. */
  readSoFar?(): ReadSoFar | null;
}

export type Services = ReturnType<typeof createServices>;

/** What the screens ask for besides chats and goals (`protocol/services.ts`), with its routes. */
export function createServices({ store, settings, shelf, home, grounds = groundsOfOwner(home), guest = null, person = '', now, environment, accounts, newPlaces, letsLoad, onlyAsk, adapters, limitMs, tryMs, readSoFar }: ServicesPorts) {
  const listeners = new Set<(topics: Topic[]) => void>();
  const news = (...topics: Topic[]) => {
    for (const listener of listeners) listener(topics);
  };

  const projects = createProjects({ store, home, grounds, now, news });
  const clones = createClones({ home, grounds, add: projects.add, news: () => news('projects') });
  const agents = createAgents({ store, cards: ownCardsIn(home), environment, accounts, newPlaces, letsLoad, onlyAsk, now, news, adapters, limitMs, tryMs });
  const table = settingTable({ store, settings, shelf, agents: agents.there, news });
  const plan = createPlan({ store, agents, accounts, environment, now, news });
  const house: Route = {
    method: 'GET',
    path: '/api/house',
    for: 'device',
    run(_, { id, name }) {
      const { language, layout, colours } = table.valuesOf(null);
      const body: House = {
        version, language, layout, colours,
        first: store.projects.list().length === 0,
        computer: { name: hostname().replace(/\.local$/, ''), system: systems[process.platform] ?? 'other', home: homedir() },
        device: { id, name }, guest, person, hasGit: isGitHere(),
      };
      return { body };
    },
  };
  const routes: Route[] = [house, ...projectRoutes({ projects, clones }), ...agents.routes, ...(accounts?.routes ?? []), ...table.routes, ...skillRoutes({ shelf, news }), ...plan.routes, ...findRoutes({ store, now, readSoFar }), ...findInRoutes(store)];

  return {
    routes,
    agents,
    projects,
    isFetching: () => clones.list().some(({ state }) => state === 'running'),
    /** An answer has become another one. */
    news,
    /** One setting as it holds in this project. */
    valueOf: table.valueOf,
    /** Hears what goals hear. */
    heard: (chatId: string, event: AgentEvent): void => plan.heard(chatId, event),
    /** Called when an answer has become another one. Gives back what takes the listener off again. */
    onNews(listener: (topics: Topic[]) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async close(): Promise<void> {
      plan.close();
      agents.close();
      projects.close();
      await clones.close();
    },
  };
}
