import { z } from 'zod';

import { SkipWishSchema } from '../../protocol/more-settings.ts';
import { check, type Route } from '../http.ts';
import type { Outside } from './outside.ts';

const ListSchema = z.object({ project: z.string().optional() });
const PageSchema = z.object({ before: z.coerce.number().int().nonnegative().optional() });

export function outsideRoutes(outside: Pick<Outside, 'list' | 'page' | 'troubles' | 'skipped' | 'skip'>): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/outside',
      for: 'device',
      async run({ query }) {
        const { project } = check(ListSchema, Object.fromEntries(query));
        return { body: { chats: await outside.list(project), troubles: outside.troubles() } };
      },
    },
    {
      method: 'GET',
      path: '/api/outside/:adapter/:id/items',
      for: 'device',
      async run({ params, query }) {
        const { before } = check(PageSchema, Object.fromEntries(query));
        return { body: await outside.page(params.adapter!, params.id!, before ?? null) };
      },
    },
    { method: 'GET', path: '/api/outside/skipped', for: 'device', run: () => ({ body: { folders: outside.skipped() } }) },
    {
      method: 'POST',
      path: '/api/outside/skipped',
      for: 'device',
      run({ body }) {
        const { folder, on } = check(SkipWishSchema, body);
        outside.skip(folder, on);
        return { body: { folders: outside.skipped() } };
      },
    },
  ];
}
