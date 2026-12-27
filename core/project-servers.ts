import { createHash } from 'node:crypto';
import { z } from 'zod';

import { canLeaveOut } from '../adapters/leave-out.ts';
import type { Server } from '../adapters/server-forms.ts';
import type { Heard } from '../protocol/agent-files.ts';
import { ProjectServerWishSchema, type ProjectServers } from '../protocol/more-settings.ts';
import type { Topic } from '../protocol/wire.ts';
import { copiesIn } from './agent-files/copies.ts';
import { lookAt, type World } from './agent-files/places.ts';
import { hide } from './agent-files/secrets.ts';
import { listServers, openServer } from './agent-files/servers.ts';
import { check, type Route } from './http.ts';
import type { Store } from './store/open.ts';

/** Which tool servers our chats of a project do without, and what each costs. The person's own files are only read. */

type Rows = Pick<Store['settings'], 'get' | 'set'>;
const OffSchema = z.record(z.string(), z.array(z.string()));
const CostsSchema = z.record(z.string(), z.object({ tokens: z.number().int(), tools: z.number().int(), at: z.number() }));
const mostCosts = 500;

const offIn = (rows: Pick<Rows, 'get'>, projectId: string) => OffSchema.safeParse(rows.get(projectId, 'servers-off')).data ?? {};
export const serversOff = (rows: Pick<Rows, 'get'>, projectId: string, agent: string): string[] => offIn(rows, projectId)[agent] ?? [];

/** By what is shown of it, so that nobody can try short secrets against the key. */
const keyOf = (server: Server) => createHash('sha256').update(JSON.stringify(hide(server).shown)).digest('hex').slice(0, 32);

export function projectServers({ store, world, now, news }: { store: Store; world: World; now(): number; news(...topics: Topic[]): void }) {
  const { settings } = store;
  const costs = () => CostsSchema.safeParse(settings.get('all', 'server-costs')).data ?? {};

  /** Null: what holds for all projects, where nothing is left out. */
  function answer(project: string | null): ProjectServers {
    const desk = { look: lookAt(world, project), copies: copiesIn(world.data) };
    const known = costs();
    const off = project === null ? {} : offIn(settings, project);
    const byAgent = Map.groupBy(listServers(desk).servers, ({ agent }) => agent);
    return {
      agents: [...byAgent].map(([id, servers]) => ({
        id,
        label: desk.look.parts.find(({ agent }) => agent.id === id)!.agent.label,
        can: canLeaveOut(id),
        servers: servers.map((line) => {
          const { name, side, place, version } = line;
          const cost = known[keyOf(openServer(desk, line).server)] ?? null;
          return { name, side, place, version, line: line.line, offThere: !line.on, on: line.on && !(off[id] ?? []).includes(name), cost };
        }),
      })),
    };
  }

  const routes: Route[] = [
    { method: 'GET', path: '/api/settings/servers', for: 'device', run: ({ query }) => ({ body: answer(query.get('project')) }) },
    {
      method: 'POST',
      path: '/api/settings/servers',
      for: 'device',
      run({ body }) {
        const { project, agent, name, on } = check(ProjectServerWishSchema, body);
        lookAt(world, project);
        const off = offIn(settings, project);
        const names = [...(off[agent] ?? []).filter((one) => one !== name), ...(on ? [] : [name])];
        const { [agent]: _, ...others } = off;
        const next = names.length > 0 ? { ...others, [agent]: names } : others;
        settings.set(project, 'servers-off', Object.keys(next).length > 0 ? next : null);
        news('settings');
        return { body: answer(project) };
      },
    },
  ];
  return {
    routes,
    /** A server was asked: what its tools cost is kept. */
    heard(server: Server, { ok, tokens, tools }: Heard): void {
      if (!ok) return;
      const next = { ...costs(), [keyOf(server)]: { tokens, tools: tools.length, at: now() } };
      const newest = Object.entries(next).sort(([, a], [, b]) => b.at - a.at).slice(0, mostCosts);
      settings.set('all', 'server-costs', Object.fromEntries(newest));
      news('settings');
    },
  };
}
