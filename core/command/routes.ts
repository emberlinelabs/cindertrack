import path from 'node:path';
import { z } from 'zod';
import { LevelSchema } from '../../protocol/goals.ts';
import type { Release } from '../../protocol/more-settings.ts';
import type { Core } from '../core.ts';
import { check, type Asked, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { goalStandingOf, standingOf, type Standing } from './standing.ts';

export const WishSchema = z.object({
  wish: z.string().trim().min(1).max(20_000),
  folder: z.string().max(4096).refine(path.isAbsolute, 'it has to be a whole path'),
  level: LevelSchema.exclude(['plain', 'own']).optional(),
});

/** What the command line of this computer asks. `end` ends this core and leaves the runners alone. */
export function commandRoutes({ core, address, home, end, people, newer }: { newer(): Release | null; core: Core; address: string; home: string; end(): void; /** The others with something at work. */ people(): Standing['people'] }): Route[] {
  const standing = () => ({ ...standingOf(core.store, { address, home }), people: people(), newer: newer() });
  return [
    { method: 'GET', path: '/api/state', for: 'computer', run: () => ({ body: standing() }) },
    {
      method: 'POST',
      path: '/api/end',
      for: 'computer',
      run({ gone }, device) {
        // From a phone nobody could start it again.
        if (device) throw new Refusal(403, 'only-here', 'CinderTrack can only be ended on its own computer: cindertrack stop');
        const { working, people } = standing();
        // Once the answer is out.
        gone.addEventListener('abort', end, { once: true });
        return { body: { working: people.reduce((sum, person) => sum + person.working, working.length) } };
      },
    },
    {
      method: 'POST',
      path: '/api/wishes',
      for: 'computer',
      async run({ body }: Asked) {
        const { wish, folder, level } = check(WishSchema, body);
        return { body: await core.wish(folder, wish, level) };
      },
    },
    {
      method: 'GET',
      path: '/api/wishes/:id',
      for: 'computer',
      run({ params }) {
        const body = goalStandingOf(core.store, params.id!);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such goal.');
        return { body };
      },
    },
  ];
}
