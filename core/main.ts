import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname, userInfo } from 'node:os';
import path from 'node:path';
import { adapterOf, realAdapters } from '../adapters/index.ts';
import { newId } from '../protocol/ids.ts';
import { copiesIn } from './agent-files/copies.ts';
import { chatFileRoutes } from './chats/file-routes.ts';
import { systemClock } from './chats/clock.ts';
import { takeInRoutes } from './chats/take-in.ts';
import { printedRoutes } from './chats/printed.ts';
import { wholeRoutes } from './chats/whole.ts';
import { outsideRoutes } from './chats/outside-routes.ts';
import { chatRoutes } from './chats/routes.ts';
import { reachCore } from './command/reach.ts';
import { commandRoutes } from './command/routes.ts';
import { createCore, type Core, type CoreOptions } from './core.ts';
import { createDoor } from './door.ts';
import { extrasOf, ownExtrasOf } from './extras.ts';
import { groundsOfOwner, groundsWithin, type Grounds } from './files/grounds.ts';
import { goalRoutes } from './goals/routes.ts';
import { Held, holdHome } from './hold.ts';
import { folderOf, portsOf } from './live/from-store.ts';
import { mcpOver } from '../runner/mcp.ts';
import { createMachines } from './machines/machines.ts';
import { packOf } from './machines/pack.ts';
import { guestIn, heardFirst, standBeside, toldCode, type Guest } from './people/guest.ts';
import { ownEnvironment } from './people/home.ts';
import { createPeople, markOf, wayOf } from './people/people.ts';
import { writePrivate } from './private-file.ts';
import { keysIn } from './push/keys.ts';
import { createWebhooks } from './push/webhooks.ts';
import { addNewPlaces, shellEnvironment } from './shell-environment.ts';
import { readStartOptions, type StartOptions } from './start-options.ts';
import { endOf } from './log-end.ts';
import { coreBy } from './programs.ts';
import { goOnAs } from './restart.ts';
import { createShells } from './shells/shells.ts';
import { comeBack, holdOn, isKept, isWatched } from './update/over.ts';
import { protocol, version } from './version.ts';

const signals = ['SIGINT', 'SIGTERM'] as const;
/** So long at most the core takes to end once something has gone wrong. */
const mostEnding = 10_000;

/** Ends the core in good order. Null: there is nothing yet to close. */
let endNow: (() => void) | null = null;
let isEnding = false;
/** The end was nobody's wish. What started the core sees it by the code, and starts it again. */
let hasFailed = false;
// An error nobody caught may have left anything half done, so the core does not go on. The agents' runners do, and the next core takes them up.
const fail = (error: Error): void => {
  console.error(new Date().toISOString(), 'An error that nobody caught, so CinderTrack ends:', error);
  hasFailed ||= !isEnding;
  if (!endNow) process.exit(1);
  setTimeout(() => process.exit(hasFailed ? 1 : 0), mostEnding);
  endNow();
};
process.on('uncaughtException', fail);
const logEnd = endOf(process.stderr);
// The terminal or the program that read this may be gone. That is no reason to end.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});

/** `door.json` in the data folder: where the core listens, and what proves to it that somebody can read this file. */
export interface DoorNote {
  address: string;
  secret: string;
}

function giveUp(reason: string, code = 1): never {
  console.error(reason);
  process.exit(code);
}
/** What stands in the way is another program, which the watcher of an update must not take for a fault of the new version. */
const keptBy = (reason: string): never => giveUp(reason, isWatched() ? isKept : 1);

function orGiveUp<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    return giveUp((error as Error).message);
  }
}

/** Where another core has the data already, whoever wants to see it is taken there; everybody else hears of it. */
async function goThereOrGiveUp(error: unknown): Promise<never> {
  if (error instanceof Held && process.env.CINDERTRACK_AT_LOGIN === '1') {
    // It runs already: no failure after which the system would try again and again.
    console.error(error.message);
    return process.exit(0);
  }
  if (!(error instanceof Held)) return giveUp((error as Error).message);
  if (!process.argv.includes('--open')) return keptBy(error.message);
  const there = await reachCore(home).catch(() => null);
  if (!there) return keptBy(error.message);
  const { link } = await there.call<{ link: string }>('POST', '/api/codes');
  say(there.standing, 'CinderTrack already runs');
  openBrowser(link);
  return process.exit(0);
}

/** `--json`: one line for a program, such as one that starts this over SSH. */
function say({ address, pid, version }: { address: string; pid: number; version: string }, words: string): void {
  console.log(process.argv.includes('--json') ? JSON.stringify({ running: true, address, home, pid, version }) : `${words} on ${address}, data in ${home}`);
}

// What begins it at login is told only what it needs to start: no key of a shell stands in a file for that.
if (process.env.CINDERTRACK_AT_LOGIN === '1') {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('CINDERTRACK_')));
  Object.assign(process.env, await shellEnvironment(process.env, process.execPath), own);
}
const { port, home, addresses, sshConfig, pack }: StartOptions = orGiveUp(() => readStartOptions(process.env));
const guest = guestIn(process.env);
// Node hangs up after 5 seconds. On a slow line a page asks again just then, and an iPhone takes that for a lost connection.
const http = createServer({ keepAliveTimeout: 75_000 });
const adapters = await Promise.all(realAdapters().map((id) => adapterOf(id)));

http.on('error', (error: NodeJS.ErrnoException) => {
  if (guest || error.code !== 'EADDRINUSE') giveUp(`Cannot listen on ${guest?.door ?? `port ${port}`}: ${error.message}`);
  // Taken by a CinderTrack with the same data, another port is no way out.
  try {
    if (existsSync(home)) holdHome(home, '', 0);
  } catch (held) {
    return void goThereOrGiveUp(held);
  }
  execFile('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], (_, output) => {
    const [, pid, name] = output.match(/^p(\d+)\nc(.+)$/m) ?? [];
    keptBy(`Port ${port} is taken by ${pid ? `${name}, process ${pid}` : 'another process'}. CINDERTRACK_PORT sets another one.`);
  });
});

if (guest) await openForGuest(guest);
// The port first: where it is taken by a stranger, nothing is made in the data folder.
else http.listen(port, '127.0.0.1', openForOwner);

/** What both have: all of the core, and the routes that are nobody's but the person's own. */
function build(options: Pick<CoreOptions, 'address' | 'guest' | 'mark' | 'person' | 'held'> & { grounds: Grounds }) {
  const core = createCore({ isReal: !options.guest, home, environment: () => process.env, newPlaces: () => addNewPlaces(process.env, process.execPath), outsideOf: adapters, ...options });
  const keys = keysIn(home);
  const ports = portsOf(core.store, { act: (action, by, id) => core.act(action, by.name, id), bring: core.bring, goalLines: core.goals.lines, onNews: core.services.onNews, surfaces: core.surfaces, shows: core.shows, isThere: core.isThere, stuck: core.stuck });
  const isThere = (projectId: string | null) => projectId !== null && core.far.folderOf(projectId) !== null;
  const shells = createShells({
    there: { run: (projectId, line) => (isThere(projectId) ? core.far.terminalIn(projectId, line) : null), seen: (shell) => (isThere(shell.projectId) ? core.far.seenShell(shell) : shell) },
    home, folderOf: folderOf(core.store), mayOpen: options.grounds.has, insistLine: core.trust.insistLine, environmentOf: core.environments.ofProject, agentsMayRead: () => core.store.settings.get('all', 'agents-read-shells') === true });
  core.terminals.use(shells);
  core.shared.use(shells);
  core.agentShells.use(shells);
  core.devServers.use(shells);
  const webhooks = createWebhooks({ ports, seal: core.store.seal, clock: systemClock, isGuest: Boolean(options.guest) });
  const routes = [
    ...webhooks.routes, ...core.beside.routes, ...core.terminals.routes, ...outsideRoutes(core.outside), ...chatRoutes(core), ...chatFileRoutes(core), ...wholeRoutes(core), ...printedRoutes(core), ...takeInRoutes({ ...core, now: Date.now }), ...core.rules.routes, ...core.trust.routes, ...core.asides, ...goalRoutes(core),
    ...core.programs.routes, ...core.devServers.routes,
  ];
  const id = (core.store.settings.get('all', 'core-id') as string | null) ?? newId();
  core.store.settings.set('all', 'core-id', id);
  const machines = createMachines({
    home, sshConfig, self: { id, version, protocol }, name: hostname().replace(/\.local$/, ''), pack: () => packOf(version, path.join(home, 'machines'), pack),
    nodes: process.env.CINDERTRACK_TEST_NODES ? JSON.parse(readFileSync(process.env.CINDERTRACK_TEST_NODES, 'utf8')) : undefined, far: core.far,
  });
  const parts = { http, machines, ports, keys, shells, services: core.services, home, askOnce: core.askOnce, trust: core.trust, grounds: options.grounds, agents: mcpOver({ enter: core.enter }) };
  return { core, shells, machines, webhooks, routes, parts };
}
function begun({ core }: { core: Core }): void {
  void core.outside.look();
  // Looking at the copies takes away what is older than 30 days.
  copiesIn(home).list();
}

/** Once: a second Ctrl+C ends it at once. */
function endsWith(work: () => Promise<void>, last: () => void = () => process.exit(hasFailed ? 1 : 0)): () => void {
  const end = () => {
    if (isEnding) return;
    isEnding = true;
    for (const signal of signals) process.off(signal, end);
    void work().catch((error) => console.error('Not everything could be closed:', error)).then(last);
  };
  for (const signal of signals) process.on(signal, end);
  return (endNow = end);
}

async function openForOwner(): Promise<void> {
  const { port } = http.address() as AddressInfo;
  const address = `http://127.0.0.1:${port}`;
  // First, because it makes the folder this core's own.
  let built;
  try {
    built = build({ address: `${address}/mcp`, grounds: groundsOfOwner(home), person: nameOfOwner(), held: () => comeBack(home) });
  } catch (error) {
    return void (await goThereOrGiveUp(error));
  }
  const { core, shells, machines, webhooks, routes, parts } = built;
  const { store, services } = core;
  const people = orGiveUp(() => createPeople({
    home, port, addresses, environment: process.env, of: nameOfOwner(), news: services.news, restMs: Number(process.env.CINDERTRACK_TEST_REST) || undefined,
    projects: () => store.shown.projects(store.projects.list()),
  }));
  const end = endsWith(async () => {
    door.close();
    machines.close();
    webhooks.close();
    await Promise.all([extras.close(), people.close()]);
    // Another core may have written its own note since.
    if (existsSync(noteFile) && readFileSync(noteFile, 'utf8').includes(door.secret)) rmSync(noteFile);
    await core.close();
  }, () => (next ? goOnAs(commandNext(next), port) : process.exit(hasFailed ? 1 : 0)));
  let next: (() => string[]) | null = null;
  const restart = (wanted: () => string[]) => {
    next = wanted;
    end();
  };
  const extras = extrasOf({ core, shells, home, stop: end, restart, others: people.holds, logEnd, owner: nameOfOwner() });
  const door = createDoor({ ...parts, addresses, people, news: core.services.news, person: extras.person, openIn: extras.openIn, more: { ...core.beside, routes: [...routes, ...commandRoutes({ core, address, home, end, people: people.working, newer: extras.newer }), ...extras.routes], programs: core.programs.keys } });
  begun(built);
  holdOn({ data: home, address, recovered: core.recovered, after: Number(process.env.CINDERTRACK_TEST_HOLDS) || undefined, fail });
  // For the test that asks every one of them as somebody else: a new one is in it by itself.
  const { CINDERTRACK_TEST_ROUTES: routesFile } = process.env;
  if (routesFile) writeFileSync(routesFile, JSON.stringify({ lines: door.lines, routes: door.routes.map(({ method, path, for: whom, secret, far }) => ({ method, path, for: whom, secret, far })) }));

  const noteFile = path.join(home, 'door.json');
  writePrivate(noteFile, { address, secret: door.secret } satisfies DoorNote);
  say({ address, pid: process.pid, version }, 'CinderTrack');
  // A code never lands in a log: it is said only on a screen.
  if (process.stdout.isTTY && !process.argv.includes('--json')) console.log(`To sign this browser in, once and within 5 minutes: ${door.linkIn()}`);
  if (process.argv.includes('--open')) openBrowser(door.linkIn());
}

/** Where what comes next cannot be written down, this one goes on. */
function commandNext(next: () => string[]): string[] {
  try {
    return next();
  } catch (error) {
    console.error('The other CinderTrack could not take over:', error);
    return coreBy();
  }
}

/** The core of an invited person: behind the owner's door, with their own folders, and without what belongs to the computer. */
async function openForGuest({ id, name, of, port, addresses, door: place, work, terminal, asks }: Guest): Promise<void> {
  const now = await heardFirst();
  const grounds = groundsWithin(() => [work, home, ...now.shared]);
  const way = `http://127.0.0.1:${port}${wayOf(id)}`;
  const built = orGiveUp(() => build({ address: `${way}/mcp`, grounds, guest: { of, terminal, asks }, person: name, mark: markOf(id) }));
  const { core, shells, machines, webhooks, routes, parts } = built;
  const own = ownExtrasOf({ core, home, isFixed: (name) => Object.hasOwn(ownEnvironment(path.dirname(home)), name) });
  const door = createDoor({
    ...parts, addresses, person: own.person, systemBin: async () => false, behind: { port, phone: () => now.phone, mark: markOf(id), made: toldCode, terminal },
    more: { ...core.beside, routes: [...routes, ...own.routes], programs: core.programs.keys },
  });
  const end = endsWith(async () => {
    door.close();
    machines.close();
    webhooks.close();
    await own.close();
    await core.close();
  });
  begun(built);
  // What a core that was killed has left. The folder is ours alone since the store is open.
  rmSync(place, { force: true });
  http.listen(place, () => standBeside({ core, door, shells, shared: () => now.shared, isMine: grounds.has, end }));
}

/** As the account of the computer has it written down: for the word of welcome, and for those who are invited here. */
function nameOfOwner(): string {
  const { username } = userInfo();
  const full = process.platform === 'darwin' ? spawnSync('id', ['-F'], { encoding: 'utf8' }).stdout : '';
  return full?.trim() || username;
}

/** shortcut: for a moment other users of this computer can read the code in the list of processes; a page in a private file would hide it. */
function openBrowser(link: string): void {
  const [program, ...args] = { darwin: ['open'], win32: ['explorer'] }[process.platform as string] ?? ['xdg-open'];
  // The link stands on the screen as well.
  spawn(program!, [...args, link], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
