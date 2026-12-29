import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { sourceOf as sourceNow, type Source } from '../adapters/updates.ts';
import { isOlder } from '../newest.mjs';
import { UpdateAgentsWishSchema, UpdateWishSchema, type AgentVersion } from '../protocol/more-settings.ts';
import type { ShellLine } from '../protocol/shells.ts';
import type { Topic } from '../protocol/wire.ts';
import type { createAgents } from './agents.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Shells } from './shells/shells.ts';
import type { Store } from './store/open.ts';

const day = 24 * 60 * 60_000;
/** For a core that no page asks. */
const lookEvery = 5 * 60_000;
const quietEvery = 5_000;
const KeptSchema = z.record(z.string(), z.object({ at: z.number(), version: z.string().nullable(), /** Who said so. */ from: z.string().optional() }));
const WaitingSchema = z.object({
  queue: z.array(z.tuple([z.string(), z.object({
    command: z.string(), when: z.enum(['now', 'quiet']),
    /** Written before its terminal opens, with the version it had: so a core that ended in between finds that terminal again. */
    begun: z.object({ at: z.number(), was: z.string().nullable() }).optional(),
  })])),
  runs: z.array(z.tuple([z.string(), z.object({ shellId: z.string(), was: z.string().nullable() })])),
});

export interface VersionsPorts {
  store: Store;
  agents: Pick<ReturnType<typeof createAgents>, 'installed' | 'isMissing' | 'lookAgain'>;
  shells: Pick<Shells, 'open' | 'list' | 'close' | 'onList'>;
  environment(): NodeJS.ProcessEnv;
  now(): number;
  news(...topics: Topic[]): void;
  /** Whether the person wants to hear of newer versions. Without it nobody is asked but for a page of the settings. */
  isTold(): boolean;
  /** Nothing is at work. */
  isQuiet(): boolean;
  /** For tests: what is the newest at this address. */
  newestOf?(from: string): Promise<string | null>;
  sourceOf?(id: string, version: string | null): Source | undefined;
}
type There = Pick<ReturnType<VersionsPorts['agents']['installed']>[number], 'id' | 'version' | 'path'>;

/** Which version of each agent is there, whether there is a newer one, and the press that brings it, for one or for all. */
export function versionsOf({ store, agents, shells, environment, now, news, isTold, isQuiet, newestOf = askNewest, sourceOf = sourceNow }: VersionsPorts) {
  const before = WaitingSchema.safeParse(store.settings.get('all', 'agent-updates')).data;
  const updates = new Map<string, NonNullable<AgentVersion['update']>>(before?.runs.map(([id, run]) => [id, { ...run, state: 'running' }]));
  /** Those that wait for their turn. */
  const queue = new Map(before?.queue);
  /** Whoever pressed counts on it, and the terminals live on: a core that starts again goes on with both. */
  const keepWaiting = () => {
    const runs = [...updates].filter(([, { state }]) => state === 'running').map(([id, { shellId, was }]) => [id, { shellId, was }]);
    try {
      store.settings.set('all', 'agent-updates', { queue: [...queue], runs });
    } catch (error) {
      console.error('Which agents are to be updated could not be written down:', error);
    }
  };
  /** Why the last update of an agent could not begin. */
  const refused = new Map<string, string>();
  const kept = () => KeptSchema.safeParse(store.settings.get('all', 'newest-agents')).data ?? {};
  /** Installed another way, an agent gets its versions from elsewhere: what the place before said holds no more. */
  const keptOf = (id: string, from: string | null) => [kept()[id]].find((one) => one?.from === from);

  /** The time counts also when it did not answer: nobody is asked twice a day. */
  function askIfDue({ id, version: ours, path: file }: There): void {
    const from = whereNewest(file, sourceOf(id, ours));
    const before = keptOf(id, from);
    if (!from || now() - (before?.at ?? -day) < day) return;
    const keep = (version: string | null) => store.settings.set('all', 'newest-agents', { ...kept(), [id]: { at: now(), version, from } });
    keep(before?.version ?? null);
    newestOf(from).then((version) => {
      if (version === null || isClosed) return;
      keep(version);
      news('agents');
    }).catch((error) => console.error(`The newest version of ${id} could not be asked for:`, error));
  }

  function lineOf({ id, version, path: file }: There): AgentVersion {
    const source = sourceOf(id, version);
    const newest = keptOf(id, whereNewest(file, source))?.version ?? null;
    return {
      id, version, newest,
      isOlder: version !== null && newest !== null && isOlder(version, newest),
      command: source && file ? commandFor(file, source, environment()) : null,
      update: updates.get(id) ?? null,
      why: refused.get(id) ?? null,
      waits: queue.has(id) ? (queue.get(id)!.when === 'quiet' ? 'quiet' : 'turn') : null,
    };
  }

  let isClosed = false;
  /** Their terminal is over, and their version is being read. */
  const ending = new Set<string>();
  let last: ShellLine[] = [];
  /** What ran before this core began has to be asked for, until somebody answers. */
  let isHeard = updates.size === 0;
  /** The end of its terminal is the end of an update. One that is not in the list was closed. */
  function heard(list: ShellLine[]): void {
    last = list;
    isHeard = true;
    for (const [id, update] of updates) {
      if (update.state !== 'running' || ending.has(id)) continue;
      const shell = list.find((one) => one.id === update.shellId);
      if (shell?.state === 'running') continue;
      const isWell = shell?.state === 'ended' && shell.exitCode === 0;
      ending.add(id);
      void agents.lookAgain(id).then((version) => {
        ending.delete(id);
        if (isClosed) return;
        updates.set(id, { ...update, state: version !== null && version !== update.was ? 'done' : isWell ? 'same' : 'failed' });
        keepWaiting();
        news('agents');
        next();
      });
    }
  }
  const deaf = shells.onList(heard);
  const hear = () => shells.list().then(heard).catch((error) => console.error('Whether an update of an agent still runs could not be asked:', error));
  if (!isHeard) void hear();

  /** The one that is about to get its terminal. */
  let begins: { id: string; shell: Promise<string> } | null = null;
  const isRunning = (id: string) => begins?.id === id || updates.get(id)?.state === 'running';

  /** One after the other: two of one package manager would be in each other's way. */
  function next(): void {
    if (queue.size === 0 || isClosed || begins || [...updates.values()].some(({ state }) => state === 'running')) return;
    // Right after a start some are not found yet, and wait until they are.
    const isThere = new Set(agents.installed().map(({ id }) => id));
    const isIdle = isQuiet();
    const first = [...queue].find(([id, { when }]) => (isThere.has(id) || agents.isMissing(id)) && (when === 'now' || isIdle));
    if (!first) return;
    const [id, { command }] = first;
    const shell = begin(id, command);
    begins = { id, shell };
    shell
      .catch((error: Error) => {
        refused.set(id, error.message);
        console.error(`The update of ${id} could not begin:`, error);
      })
      .finally(() => {
        begins = null;
        if (isClosed) return;
        // Also what could not begin waits no more.
        queue.delete(id);
        keepWaiting();
        news('agents');
        next();
      });
  }

  async function begin(id: string, shown: string): Promise<string> {
    const { command, version } = insist(id, shown);
    const wish = queue.get(id)!;
    const nameOf = (one: string) => `Update ${one}`;
    const names = new Set(agents.installed().map((one) => nameOf(one.id)));
    const list = await shells.list();
    const ours = list.filter(({ projectId, name }) => projectId === null && names.has(name));
    // Only one that this very wish has opened: the person may have started an older one again, for something else.
    const { at, was } = wish.begun ?? { at: Infinity, was: version };
    const there = ours.find(({ name, createdAt }) => name === nameOf(id) && createdAt >= at);
    // Only a few terminals may stand there: those that went well go, and the last one of this agent.
    const over = ours.filter((one) => one !== there && one.state !== 'running' && (one.exitCode === 0 || one.name === nameOf(id)));
    // Somebody may have closed it meanwhile, and then it is gone as well.
    await Promise.all(over.map((one) => shells.close(one.id, false).catch(() => {})));
    if (!there) {
      queue.set(id, { ...wish, begun: { at: now(), was } });
      keepWaiting();
    }
    const { id: shellId } = there ?? (await shells.open({ projectId: null, name: nameOf(id), line: `${command}; exit` }));
    updates.set(id, { shellId, was, state: 'running' });
    // It may be over already: before a core began again, or before it was said that it is there.
    if (there) heard(list);
    else if (last.some((one) => one.id === shellId && one.state !== 'running')) heard(last);
    return shellId;
  }

  /** Nobody waits for it, so a full disk is said and ends nothing. */
  function look(): void {
    try {
      if (isTold()) for (const agent of agents.installed()) askIfDue(agent);
    } catch (error) {
      console.error('When the agents were last looked up could not be written down:', error);
    }
  }
  const timers = [setInterval(look, lookEvery).unref(), setInterval(() => (isHeard ? next() : void hear()), quietEvery).unref()];

  /** All of them or none. */
  function want({ agents: wanted, when }: z.infer<typeof UpdateAgentsWishSchema>): void {
    if (when === 'never') queue.clear();
    else {
      for (const { id, command } of wanted) insist(id, command);
      for (const { id, command } of wanted) if (!isRunning(id)) {
        refused.delete(id);
        // One that was begun stays so, or its terminal would not be found again.
        queue.set(id, { ...queue.get(id), command, when });
      }
    }
    keepWaiting();
    news('agents');
    next();
  }

  /** What runs is what the person saw. */
  function insist(id: string, shown: string): There & { command: string } {
    const agent = agents.installed().find((one) => one.id === id);
    if (!agent) throw new Refusal(404, 'no-agent', 'There is no such agent.');
    const { command } = lineOf(agent);
    if (command === null) throw new Refusal(409, 'cannot', 'Nobody can tell how this agent was installed. Try its own update command in a terminal, or run the install command from its maker\'s page once more.');
    if (command !== shown) throw new Refusal(409, 'changed', 'This agent was installed another way meanwhile. Look at the command again.');
    return { ...agent, command };
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/agents/versions',
      for: 'device',
      run() {
        const all = agents.installed();
        for (const agent of all) askIfDue(agent);
        return { body: { agents: all.map(lineOf) } };
      },
    },
    { method: 'POST', path: '/api/agents/versions', for: 'device', run: async ({ body }) => (want(check(UpdateAgentsWishSchema, body)), {}) },
    {
      method: 'GET',
      path: '/api/agents/newer',
      for: 'device',
      run() {
        // So the line comes as soon as an agent was found, or the person wants to hear of it.
        look();
        return { body: { agents: isTold() ? agents.installed().map(lineOf).flatMap(({ id, newest, isOlder, command, waits }) => (isOlder && command !== null && !waits && !isRunning(id) ? [{ id, version: newest }] : [])) : [] } };
      },
    },
    {
      method: 'POST',
      path: '/api/agents/:id/update',
      for: 'device',
      async run({ params, body }) {
        const id = params.id!;
        want({ agents: [{ id, command: check(UpdateWishSchema, body).command }], when: 'now' });
        const shellId = begins?.id === id ? await begins.shell : isRunning(id) ? updates.get(id)!.shellId : null;
        return { body: { shellId } };
      },
    },
  ];
  return {
    routes,
    /** For tests: what the clock does. */
    look, next, hear,
    close(): void {
      isClosed = true;
      timers.forEach(clearInterval);
      deaf();
    },
  };
}

/** npm and a cask say `version`, a formula `versions`, GitHub the tag of the release. */
const NewestSchema = z.object({ version: z.string(), versions: z.object({ stable: z.string() }), tag_name: z.string() }).partial();
/** Nothing but the name of the package goes out. */
export async function askNewest(from: string): Promise<string | null> {
  const answer = await fetch(from, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000), redirect: 'error' }).catch(() => null);
  if (!answer?.ok) return null;
  const said = NewestSchema.safeParse(await answer.json().catch(() => null)).data;
  const version = said?.version ?? said?.versions?.stable ?? said?.tag_name;
  // A cask may name its build behind a comma. What is no version at all is nobody's.
  return /^v?(\d+(?:\.\d+)+(?:[-+][\w.+-]+)?)(?:,|$)/.exec(version?.slice(0, 100) ?? '')?.[1] ?? null;
}

/** As a shell takes it for one word. */
export const asWord = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

const realOf = (file: string) => (existsSync(file) ? realpathSync(file) : file);
function brewOf(real: string): { isCask: boolean; name: string } | null {
  const [, folder, name] = /\/(Cellar|Caskroom)\/([^/]+)\//.exec(real) ?? [];
  return name ? { isCask: folder === 'Caskroom', name } : null;
}

/** The address that says what the newest version is for an agent that was installed like this. Homebrew has some days after npm, and until then its command brings nothing. Null: nobody says it. */
export function whereNewest(file: string | null, source: Source | undefined): string | null {
  if (!source) return null;
  const brew = file && brewOf(realOf(file));
  // shortcut: what comes from somebody's own tap is looked up among Homebrew's, read its INSTALL_RECEIPT.json when an agent has only a tap.
  if (brew) return `https://formulae.brew.sh/api/${brew.isCask ? 'cask' : 'formula'}/${encodeURIComponent(brew.name)}.json`;
  if (source.npm) return `https://registry.npmjs.org/${source.npm}/latest`;
  return source.github ? `https://api.github.com/repos/${source.github}/releases/latest` : null;
}

/** By where its program really lies: each package manager has places of its own. */
export function commandFor(file: string, { npm, own }: Source, environment: NodeJS.ProcessEnv): string | null {
  const real = realOf(file);
  const brew = brewOf(real);
  if (brew) return ['brew', 'upgrade', ...(brew.isCask ? ['--cask'] : []), brew.name].map(asWord).join(' ');
  const at = npm ? real.lastIndexOf(`/node_modules/${npm}/`) : -1;
  if (at >= 0) {
    const place = real.slice(0, at);
    if (/\/\.bun\/install\/global$/.test(place)) return `bun add -g ${npm}@latest`;
    if (/\/pnpm\/|\/\.pnpm\//.test(real)) return `pnpm add -g ${npm}@latest`;
    // Only the global folder of an npm: a package of some project is that project's.
    if (!place.endsWith('/lib')) return null;
    const prefix = path.dirname(place);
    const first = (environment.PATH ?? '').split(path.delimiter).map((folder) => path.join(folder, 'npm')).find((npmFile) => existsSync(npmFile));
    const isItsOwn = first !== undefined && realpathSync(path.dirname(first)) === path.join(prefix, 'bin');
    return ['npm', 'install', '-g', ...(isItsOwn ? [] : ['--prefix', prefix]), `${npm}@latest`].map(asWord).join(' ');
  }
  return own && !real.includes('/node_modules/') ? [file, ...own].map(asWord).join(' ') : null;
}
