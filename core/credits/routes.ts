import { CreditKeySchema, CreditsWishSchema } from '../../protocol/credits.ts';
import { orRefusal } from '../chats/routes.ts';
import { check, type Route } from '../http.ts';
import type { CreditsDesk } from './credits.ts';

export function creditRoutes(credits: CreditsDesk): Route[] {
  const agentIn = (query: URLSearchParams) => query.get('agent') ?? '';
  return [
    { method: 'GET', path: '/api/credits', for: 'device', run: async ({ query }) => ({ body: await orRefusal(() => credits.stand(agentIn(query))) }) },
    { method: 'POST', path: '/api/credits', for: 'device', run: async ({ body }) => ({ body: await orRefusal(() => credits.change(check(CreditsWishSchema, body))) }) },
    {
      method: 'POST',
      path: '/api/credits/key',
      for: 'device',
      secret: true,
      async run({ body }) {
        const { agent, key } = check(CreditKeySchema, body);
        return { body: await orRefusal(() => credits.putKey(agent, key)) };
      },
    },
    { method: 'DELETE', path: '/api/credits/key', for: 'device', run: async ({ query }) => ({ body: await orRefusal(() => credits.takeKey(agentIn(query))) }) },
  ];
}
