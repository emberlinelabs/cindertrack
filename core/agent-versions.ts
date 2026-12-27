import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { sources, type Source } from '../adapters/updates.ts';
import { isOlder } from '../newest.mjs';
import { UpdateWishSchema, type AgentVersion } from '../protocol/more-settings.ts';
import type { ShellLine } from '../protocol/shells.ts';
import type { Topic } from '../protocol/wire.ts';
import type { createAgents } from './agents.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Shells } from './shells/shells.ts';
import type { Store } from './store/open.ts';

const day = 24 * 60 * 60_000;
const KeptSchema = z.record(z.string(), z.object({ at: z.number(), version: z.string().nullable() }));

export interface VersionsPorts {
  store: Store;
  agents: Pick<ReturnType<typeof createAgents>, 'installed' | 'lookAgain'>;
  shells: Pick<Shells, 'open' | 'onList'>;
  environment(): NodeJS.ProcessEnv;
  now(): number;
  news(...topics: Topic[]): void;
  /** For tests: what the registry says is the newest of a package. */
  newestOf?(name: string): Promise<string | null>;
  sourceOf?(id: string): Source | undefined;
}

/** Which version of each agent is there, whether there is a newer one, and the one press that brings it. */
export function versionsOf({ store, agents, shells, environment, now, news, newestOf = askRegistry, sourceOf = (id) => sources[id] }: VersionsPorts) {
  const updates = new Map<string, NonNullable<AgentVersion['update']>>();
  const kept = () => KeptSchema.safeParse(store.settings.get('all', 'newest-agents')).data ?? {};

  /** The time counts also when it did not answer: nobody is asked twice a day. */
  function askIfDue(id: string): void {
    const name = sourceOf(id)?.npm;
    if (!name || now() - (kept()[id]?.at ?? -day) < day) return;
    const keep = (version: string | null) => store.settings.set('all', 'newest-agents', { ...kept(), [id]: { at: now(), version } });
    keep(kept()[id]?.version ?? null);
    newestOf(name).then((version) => {
      if (version === null || isClosed) return;
      keep(version);
      news('agents');
    }).catch((error) => console.error(`The newest version of ${name} could not be asked for:`, error));
  }

  function lineOf({ id, version, path: file }: { id: string; version: string | null; path: string | null }): AgentVersion {
    const source = sourceOf(id);
    const newest = kept()[id]?.version ?? null;
    return {
      id, version, newest,
      isOlder: version !== null && newest !== null && isOlder(version, newest),
      command: source && file ? commandFor(file, source, environment()) : null,
      update: updates.get(id) ?? null,
    };
  }

  let isClosed = false;
  const deaf = shells.onList((list: ShellLine[]) => {
    for (const [id, update] of updates) {
      if (update.state !== 'running') continue;
      const shell = list.find((one) => one.id === update.shellId);
      if (shell?.state === 'running') continue;
      const isWell = shell?.state === 'ended' && shell.exitCode === 0;
      updates.set(id, { ...update, state: 'failed' });
      void agents.lookAgain(id).then((version) => {
        updates.set(id, { ...update, state: version !== null && version !== update.was ? 'done' : isWell ? 'same' : 'failed' });
        news('agents');
      });
    }
  });

  async function update(id: string, shown: string): Promise<string> {
    const agent = agents.installed().find((one) => one.id === id);
    if (!agent) throw new Refusal(404, 'no-agent', 'There is no such agent.');
    const line = lineOf(agent);
    if (updates.get(id)?.state === 'running') return updates.get(id)!.shellId;
    if (line.command === null) throw new Refusal(409, 'cannot', 'Nobody can tell how this agent was installed. Try its own update command in a terminal, or run the install command from its maker\'s page once more.');
    // What runs is what the person saw.
    if (line.command !== shown) throw new Refusal(409, 'changed', 'This agent was installed another way meanwhile. Look at the command again.');
    // The end of the shell is the end of the update, and says how it went.
    const shell = await shells.open({ projectId: null, name: `Update ${id}`, line: `${line.command}; exit` });
    updates.set(id, { shellId: shell.id, was: agent.version, state: 'running' });
    news('agents');
    return shell.id;
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/agents/versions',
      for: 'device',
      run() {
        const all = agents.installed();
        for (const { id } of all) askIfDue(id);
        return { body: { agents: all.map(lineOf) } };
      },
    },
    { method: 'POST', path: '/api/agents/:id/update', for: 'device', run: async ({ params, body }) => ({ body: { shellId: await update(params.id!, check(UpdateWishSchema, body).command) } }) },
  ];
  return {
    routes,
    close(): void {
      isClosed = true;
      deaf();
    },
  };
}

/** Nothing but the name of the package goes out. */
async function askRegistry(name: string): Promise<string | null> {
  const answer = await fetch(`https://registry.npmjs.org/${name}/latest`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000), redirect: 'error' }).catch(() => null);
  if (!answer?.ok) return null;
  return z.object({ version: z.string().max(100) }).safeParse(await answer.json().catch(() => null)).data?.version ?? null;
}

/** As a shell takes it for one word. */
export const asWord = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

/** By where its program really lies: each package manager has places of its own. */
export function commandFor(file: string, { npm, own }: Source, environment: NodeJS.ProcessEnv): string | null {
  const real = existsSync(file) ? realpathSync(file) : file;
  const brew = /\/(Cellar|Caskroom)\/([^/]+)\//.exec(real);
  if (brew) return ['brew', 'upgrade', ...(brew[1] === 'Caskroom' ? ['--cask'] : []), brew[2]!].map(asWord).join(' ');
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
