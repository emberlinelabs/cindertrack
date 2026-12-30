import { isIP } from 'node:net';
import { z } from 'zod';
import { check, type Route } from '../http.ts';
import type { Ports } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import type { Bell } from './bell.ts';
import type { Sender } from './send.ts';
import { firstRing } from './words.ts';

const bytes = (count: number) => z.string().refine((text) => Buffer.from(text, 'base64url').length === count, `not ${count} bytes in base64url`);
/** The service of a browser stands in the internet under a name of its own. What we send there must not reach a machine of the home network. */
const isPublic = (address: string) => {
  const hostname = URL.parse(address)?.hostname ?? '';
  return hostname.includes('.') && !hostname.endsWith('.') && isIP(hostname) === 0 && !/\.(?:local|localhost|internal|intranet|lan|home|home\.arpa|ts\.net)$/.test(hostname);
};
const SubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2048).refine(isPublic, 'not an address in the internet'),
  // What a P-256 key and the secret beside it measure; anything else fails only when it rings.
  keys: z.object({ p256dh: bytes(65), auth: bytes(16) }),
});
const WhenDoneSchema = z.object({ chatId: z.string(), on: z.boolean(), /** Each time, and not only the next. */ always: z.boolean().default(false) });

export function pushRoutes({ ports, bell, sender, publicKey }: { ports: Ports; bell: Bell; sender: Sender; publicKey: string }): Route[] {
  const { subscriptions } = ports;
  const of = (deviceId: string) => subscriptions.list().filter((one) => one.deviceId === deviceId);

  async function ringNow(deviceId: string): Promise<{ error: string | null }> {
    const [sent] = await sender.send(firstRing(bell.badge(), bell.manner().language), { urgent: true, only: deviceId });
    return { error: sent ? sent.error : 'Notifications are not on for this device.' };
  }

  return [
    {
      method: 'GET',
      path: '/api/push',
      for: 'device',
      run: (_, { id }) => ({ body: { key: publicKey, on: of(id).length > 0, whenDone: bell.whenDone(), alwaysDone: bell.alwaysDone(), /** Some device rings. */ anywhere: subscriptions.list().length > 0, ...bell.manner() } }),
    },
    {
      // Also at every start of the page: browsers change the address without a word.
      method: 'POST',
      path: '/api/push',
      for: 'device',
      async run({ body, headers }, { id }) {
        const { endpoint, keys: its } = check(SubscriptionSchema, body);
        // What a ring opens has to lie at the address this device came in at. A page always says it; the gate has looked at it.
        const { origin } = headers;
        const keys = { ...its, ...(typeof origin === 'string' && /^https?:/.test(origin) && { origin }) };
        const before = of(id);
        subscriptions.add(id, { endpoint, keys }, Date.now());
        for (const old of before) if (old.endpoint !== endpoint) subscriptions.remove(old.endpoint);
        return { body: before.length > 0 ? { error: null } : await ringNow(id) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/push',
      for: 'device',
      run(_, { id }) {
        for (const { endpoint } of of(id)) subscriptions.remove(endpoint);
        return {};
      },
    },
    { method: 'POST', path: '/api/push/try', for: 'device', run: async (_, { id }) => ({ body: await ringNow(id) }) },
    {
      method: 'POST',
      path: '/api/push/when-done',
      for: 'device',
      run({ body }) {
        const { chatId, on, always } = check(WhenDoneSchema, body);
        if (!ports.cursor(chatId)) throw new Refusal(404, 'not-found', 'There is no such chat.');
        bell.ringWhenDone(chatId, on ? (always ? 'always' : 'once') : null);
        return {};
      },
    },
  ];
}
