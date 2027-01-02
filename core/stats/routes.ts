import { EffortsWishSchema, StatsWishSchema, ZoneWishSchema } from '../../protocol/stats.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import { activityOf, chatStatsOf } from './board.ts';
import { flowOf, flowOfGoal } from './flow.ts';
import { planHistoryOf } from './plan-history.ts';
import type { StatsDesk } from './stats.ts';
import { turnsOf } from './turns.ts';

export function statsRoutes(stats: StatsDesk, store: Store): Route[] {
  return [
    { method: 'GET', path: '/api/stats', for: 'device', run: ({ query }) => ({ body: stats.of(check(StatsWishSchema, Object.fromEntries(query))) }) },
    { method: 'GET', path: '/api/stats/by-effort', for: 'device', run: ({ query }) => ({ body: stats.byEffort(check(StatsWishSchema, Object.fromEntries(query))) }) },
    { method: 'GET', path: '/api/stats/tools', for: 'device', run: ({ query }) => ({ body: stats.tools(check(StatsWishSchema.pick({ from: true, to: true, project: true, adapter: true }), Object.fromEntries(query))) }) },
    { method: 'GET', path: '/api/stats/asked', for: 'device', run: ({ query }) => ({ body: stats.asked(check(StatsWishSchema.pick({ from: true, to: true, project: true }), Object.fromEntries(query))) }) },
    { method: 'GET', path: '/api/stats/course', for: 'device', run: () => ({ body: stats.course() }) },
    { method: 'GET', path: '/api/stats/plan', for: 'device', run: async ({ query }) => ({ body: await planHistoryOf(store, query.get('adapter') ?? '', Date.now()) }) },
    { method: 'GET', path: '/api/stats/efforts', for: 'device', run: ({ query }) => ({ body: stats.efforts(check(EffortsWishSchema, { adapter: query.get('adapter') ?? '', models: query.getAll('model') })) }) },
    {
      method: 'POST',
      path: '/api/stats/zone',
      for: 'device',
      run({ body }) {
        stats.setZone(check(ZoneWishSchema, body).zone);
        return { body: { zone: stats.zone() } };
      },
    },
    { method: 'GET', path: '/api/stats/activity', for: 'device', run: ({ query }) => ({ body: activityOf(store, Date.now(), query.get('project')) }) },
    {
      method: 'GET',
      path: '/api/chats/:id/stats',
      for: 'device',
      run({ params }) {
        const body = chatStatsOf(store, params.id!, stats.scale);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such chat.');
        return { body };
      },
    },
    {
      method: 'GET',
      path: '/api/chats/:id/turns',
      for: 'device',
      run({ params }) {
        const body = turnsOf(store, params.id!);
        if (!body) throw new Refusal(404, 'not-found', 'There is no such chat.');
        return { body };
      },
    },
    ...([['chats', flowOf], ['goals', flowOfGoal]] as const).map(([kind, read]): Route => ({
      method: 'GET',
      path: `/api/${kind}/:id/flow`,
      for: 'device',
      run({ params, query }) {
        const body = read(store, params.id!, stats.scale, query.get('after') ?? undefined);
        if (!body) throw new Refusal(404, 'not-found', kind === 'chats' ? 'There is no such chat.' : 'There is no such goal.');
        return { body };
      },
    })),
  ];
}
