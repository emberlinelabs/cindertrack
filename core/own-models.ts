import { ModelsWishSchema, type AgentModel } from '../protocol/services.ts';
import { check, type Route } from './http.ts';
import type { Store } from './store/open.ts';

const nameFor = (id: string) => `models:${id}`;

/** What the person has made of the models of an agent: some of their own, some hidden, some first. */
export function ownModelsOn({ settings }: Pick<Store, 'settings'>, changed: () => void) {
  const of = (id: string) => ModelsWishSchema.catch({}).parse(settings.get('all', nameFor(id)) ?? {});

  /** The models the agent tells of, with that. */
  function withOwn(id: string, told: AgentModel[]): AgentModel[] {
    const { own = [], hidden = [], first = [] } = of(id);
    if (own.length + hidden.length + first.length === 0) return told;
    // Only what every other one can do is surely offered, and a price nobody knows counts as the highest.
    const [one, ...rest] = told;
    const efforts = one?.efforts.filter((effort) => rest.every((other) => other.efforts.includes(effort))) ?? [];
    const rank = Math.max(0, ...told.map((model) => model.rank)) + 1;
    const added = own.filter((name) => !told.some((model) => model.id === name)).map((name): AgentModel => ({ id: name, label: name, efforts, defaultEffort: null, fast: false, context: null, rank, own: true }));
    return [...told, ...added].map((model) => ({ ...model, ...(hidden.includes(model.id) && { hidden: true }), ...(first.includes(model.id) && { first: true }) }));
  }

  const route = (answer: () => Promise<unknown>, insist: (id: string) => void): Route => ({
    method: 'POST', path: '/api/agents/:id/models', for: 'device',
    async run({ params, body }) {
      const id = params.id!;
      insist(id);
      const next = Object.fromEntries(Object.entries({ ...of(id), ...check(ModelsWishSchema, body) }).map(([name, all]) => [name, [...new Set(all)]]).filter(([, all]) => all!.length > 0));
      settings.set('all', nameFor(id), Object.keys(next).length > 0 ? next : null);
      changed();
      return { body: await answer() };
    },
  });
  return { withOwn, route };
}
