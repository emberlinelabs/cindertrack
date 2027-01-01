import { z } from 'zod';

import { AloneSchema } from '../../protocol/goals.ts';
import type { Core } from '../core.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import { Refused } from './states.ts';

/** Undefined when it is no JSON: then the shape refuses it. */
const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return undefined;
  }
};
const FileSchema = z.object({ path: z.string().min(1).max(4096) });

export function goalRoutes({ goal: opened, goals, home, lately }: Pick<Core, 'goal' | 'goals' | 'home' | 'lately'>): Route[] {
  /** What a goal refuses, for a page. */
  const orRefuse = async <T>(work: Promise<T>): Promise<{ body: T }> => {
    try {
      return { body: await work };
    } catch (error) {
      if (error instanceof Refused) throw new Refusal(error.code === 'no-goal' ? 404 : 409, error.code, error.text);
      throw error;
    }
  };

  return [
    {
      method: 'GET',
      path: '/api/goals/:id',
      for: 'device',
      async run({ params }) {
        const body = await opened(params.id!);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such goal.');
        return { body };
      },
    },
    {
      method: 'GET',
      path: '/api/goals/:id/changes',
      for: 'device',
      async run({ params, query }) {
        const { path } = check(FileSchema, Object.fromEntries(query));
        const { files, apart } = (await orRefuse(goals.page(params.id!))).body;
        // Only what stands on its page: this is no way to read any other file.
        if (![...files, ...apart].some((file) => file.path === path)) throw new Refusal(404, 'not-found', 'This goal has not changed such a file.');
        return orRefuse(goals.difference(params.id!, path));
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:id/landed-alone',
      for: 'device',
      // Of a rule that need not be set yet.
      run: ({ params, query }) => ({ body: lately(params.id!, check(AloneSchema, parsed(query.get('rule')))) }),
    },
    { method: 'GET', path: '/api/chats/:id/home', for: 'device', run: async ({ params }) => ({ body: await home.of(params.id!) }) },
    {
      method: 'GET',
      path: '/api/chats/:id/workflow',
      for: 'device',
      run({ params }) {
        const body = goals.wayOf(params.id!);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such chat.');
        return { body };
      },
    },
    {
      method: 'GET',
      path: '/api/chats/:id/goals',
      for: 'device',
      run({ params }) {
        const body = goals.ofChat(params.id!);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such chat.');
        return { body };
      },
    },
  ];
}
