import { homedir } from 'node:os';
import path from 'node:path';

import type { World } from './agent-files/places.ts';
import { versionsOf } from './agent-versions.ts';
import { atLoginOn, lastingNode } from './at-login.ts';
import { awakeOn, reasonsOf } from './awake.ts';
import type { Core } from './core.ts';
import { environmentRoutes } from './environment.ts';
import type { Route } from './http.ts';
import { openInOn } from './open-in.ts';
import { root } from './programs.ts';
import { projectServers } from './project-servers.ts';
import { toSystemBin } from './files/bin.ts';
import { releasesOn, tellNewer } from './releases.ts';
import { reportOn } from './report.ts';
import { restartOn } from './restart.ts';
import { runningOn } from './running.ts';
import { spaceOn, type SpacePorts } from './space.ts';
import type { Shells } from './shells/shells.ts';
import { troublesOn } from './troubles.ts';
import { updatesOn } from './update/update.ts';

interface ExtrasPorts { core: Core; shells: Shells; home: string }

/** What the settings of every person hold besides values (`protocol/more-settings.ts`), put together for the door. */
export function ownExtrasOf({ core, home, systemBin = async () => false, openFolder, isFixed }: Pick<ExtrasPorts, 'core' | 'home'> & Partial<Pick<SpacePorts, 'systemBin' | 'openFolder'>> & Pick<Parameters<typeof environmentRoutes>[0], 'isFixed'>) {
  const { store, services, environments, accounts } = core;
  const { news } = services;
  const now = Date.now;
  // All of it: what is left out here is missing without a word, such as the places of agents the person has added.
  const world: Required<World> = {
    home: homedir(), environment: process.env, data: home,
    ownPlaces: services.agents.ownPlaces,
    agentsOf: services.agents.agentsOf,
    environmentOf: (project) => environments.of({ project }),
    signedIn: (agent, project) => environments.of({ agent, ...(project !== null && { project }), account: accounts.forNew(agent, project ?? 'all') }),
    projectFolder: (id) => store.projects.list().find((project) => project.id === id)?.path ?? null,
    projects: () => store.projects.list().map(({ id }) => id),
    heard: (server, heard) => servers.heard(server, heard),
  };
  const servers = projectServers({ store, world, now, news });
  const space = spaceOn({
    store, home, now, news, systemBin, openFolder, isBrowserRunning: core.isBrowserRunning,
    deleteChat: (chatId) => core.act({ type: 'delete', chatId }, ''),
    openOutside: core.outside.openNow, lookOutside: core.outside.look,
  });
  const troubles = troublesOn({ store, home, environments, named: services.agents.named, news, onNews: services.onNews });
  const routes: Route[] = [
    ...space.routes,
    ...troubles.routes,
    ...environmentRoutes({ store, environments, news, isFixed, lookAgain: (id) => void services.agents.lookAgain(id) }),
    ...servers.routes,
  ];
  return { routes, person: world, close: () => (troubles.close(), space.close()) };
}

/** And what is the owner's alone, because there is one of it for the whole computer: its start, its sleep, its programs and the versions of its agents. */
export function extrasOf({ core, shells, home, stop, restart, others, logEnd, owner }: ExtrasPorts & { logEnd(): string; /** By name. */ owner: string; /** Ends this core in good order. */ stop(): void; restart(next: () => string[]): void; /** What other people have at work. */ others(): number }) {
  const { store, services } = core;
  const { news } = services;
  const programs = openInOn({ system: process.platform, home: homedir(), environment: process.env });
  const own = ownExtrasOf({ core, home, systemBin: toSystemBin, openFolder: (folder) => programs.open('system', folder) });
  const awake = awakeOn({ store, news, onNews: services.onNews, environment: process.env, others });
  const atLogin = atLoginOn({
    system: process.platform, uid: process.getuid?.() ?? 0, home: homedir(), data: home, environment: process.env,
    command: [lastingNode(process.env, process.execPath), path.join(root, 'cindertrack.mjs'), 'start'], store, stop,
  });
  const releases = releasesOn({ store, news });
  const isQuiet = () => {
    const { chats, runs } = reasonsOf(store);
    return chats.length + runs.length + others() === 0 && !store.chats.lines().some(({ background }) => background.length > 0);
  };
  const versions = versionsOf({ store, agents: services.agents, shells, environment: () => process.env, now: Date.now, news, isTold: () => store.settings.get('all', tellNewer) !== false, isQuiet });
  const updates = updatesOn({ data: home, news, restart, newer: releases.newer });
  const anew = restartOn({ news, restart, isQuiet, newer: releases.newer, checked: releases.checked, updates });
  const routes: Route[] = [
    ...atLogin.routes,
    ...anew.routes,
    ...releases.routes,
    ...updates.routes,
    ...runningOn({ core, shells, home, logEnd }).routes,
    // Started at login, the file also has what the one before this said when it broke off.
    ...reportOn({ store, agents: services.agents, data: home, person: owner, log: () => atLogin.logOfThis() ?? logEnd() }).routes,
    ...awake.routes,
    { method: 'GET', path: '/api/programs', for: 'device', run: () => ({ body: programs.list() }) },
    ...versions.routes,
    ...own.routes,
  ];
  const openIn = (real: string, line: number, isShown: boolean, program?: string) => isShown ? programs.show(real) : programs.open(program ?? (String(store.settings.get('all', 'open-in') ?? 'system') || 'system'), real, line);
  const close = async (): Promise<void> => {
    awake.close();
    anew.close();
    releases.close();
    versions.close();
    await own.close();
  };
  return { routes, person: own.person, openIn, newer: releases.newer, close };
}
