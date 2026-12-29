import { z } from 'zod';

import { newId } from '../protocol/ids.ts';
import { agentsIn, PresetSchema, PresetWishSchema, type Agent, type Preset } from '../protocol/services.ts';
import { asName } from './agent-tools/tools.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

const KeptSchema = z.array(PresetSchema.omit({ gone: true, slug: true }));
type Kept = z.infer<typeof KeptSchema>[number];
const place = 'presets';
const most = 50;

/** What a helper is called by to begin as this preset says. A name without Latin letters gives none. */
export const slugOf = ({ id, name }: Pick<Preset, 'id' | 'name'>): string => asName(name.replace(/đ/gi, 'd')) ?? id;
/** Of two with the same slug only the first can be called by it. */
export const withSlugs = (presets: Preset[]): Preset[] => {
  const slugs = presets.map(slugOf);
  return presets.map((one, at) => (slugs.indexOf(slugs[at]!) === at ? { ...one, slug: slugs[at] } : one));
};

/** What a preset names and its agent does not have any more. While the agent is still being looked for nobody can say. */
export function goneOf({ model, effort, permission }: Pick<Preset, 'model' | 'effort' | 'permission'>, agent: Pick<Agent, 'state' | 'installed' | 'models' | 'abilities'> | undefined): Preset['gone'] {
  if (!agent) return 'agent';
  if (agent.state === 'looking') return undefined;
  if (!agent.installed) return 'agent';
  const its = agent.models.find(({ id }) => id === model);
  if (model !== null && agent.models.length > 0 && !its) return 'model';
  if (effort !== null && its && !its.efforts.includes(effort)) return 'effort';
  return agent.abilities.permissions.includes(permission) ? undefined : 'permission';
}

/** Presets of the person. `answer`: what a page is told after each change. */
export function presetsOn({ settings }: Pick<Store, 'settings'>, changed: () => void) {
  function all(): Kept[] {
    const read = KeptSchema.safeParse(settings.get('all', place));
    return read.success ? read.data : [];
  }
  function keep(next: Kept[]): void {
    settings.set('all', place, next.length > 0 ? next.toSorted((a, b) => a.name.localeCompare(b.name)) : null);
    changed();
  }
  const mine = (id: string) => all().find((one) => one.id === id) ?? refuse(404, 'not-found', 'There is no such preset.');
  const refuse = (status: number, code: string, text: string): never => {
    throw new Refusal(status, code, text);
  };
  /** A helper is called by it, so there is one of each name. */
  function insistOnName(name: string, id: string | null): void {
    if (all().some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase())) refuse(409, 'exists', `There is a preset "${name}" already.`);
  }

  function routes(answer: () => Promise<unknown>): Route[] {
    const path = '/api/agents/presets';
    return [
      {
        method: 'POST', path, for: 'device',
        async run({ body }) {
          const wish = check(PresetWishSchema, body);
          insistOnName(wish.name, null);
          if (all().length >= most) refuse(409, 'too-many', `There are ${most} presets already. Delete one first.`);
          keep([...all(), { id: newId(), ...wish }]);
          return { body: await answer() };
        },
      },
      {
        method: 'POST', path: `${path}/:id`, for: 'device',
        async run({ params, body }) {
          const { id } = mine(params.id!);
          const wish = check(PresetWishSchema, body);
          insistOnName(wish.name, id);
          keep([...all().filter((one) => one.id !== id), { id, ...wish }]);
          return { body: await answer() };
        },
      },
      {
        method: 'DELETE', path: `${path}/:id`, for: 'device',
        async run({ params }) {
          const { id } = mine(params.id!);
          keep(all().filter((one) => one.id !== id));
          return { body: await answer() };
        },
      },
    ];
  }
  const goneIn = (preset: Kept, agents: Agent[]) => agentsIn(preset).map((one) => goneOf(one, agents.find(({ id }) => id === one.adapter))).find((gone) => gone !== undefined);
  return { all, routes, told: (agents: Agent[]): Preset[] => withSlugs(all()).map((one) => ({ ...one, gone: goneIn(one, agents) })) };
}
