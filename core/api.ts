import { renderSVG } from 'uqr';
import { z } from 'zod';
import { nameOfBrowser, type Devices } from './auth/devices.ts';
import { cookieFor, notOverheard, type Gate } from './auth/gate.ts';
import type { Pairing } from './auth/pairing.ts';
import type { PhoneDoor } from './auth/reach.ts';
import type { WifiDoor } from './auth/wifi.ts';
import { check, type Answered, type Asked, type Route } from './http.ts';
import type { Ports } from './live/ports.ts';
import { ours } from './programs.ts';
import { Refusal } from './refusal.ts';
import type { Live } from './ws.ts';

const PairSchema = z.object({ code: z.string().max(500), name: z.string().optional(), /** That the page has scanned the picture, where the way there has listeners. */ proof: z.string().regex(/^[0-9a-f]{64}$/).optional() });
const CodeSchema = z.object({ way: z.enum(['wifi']).optional() }).default({});
const TurnSchema = z.object({ on: z.boolean() });
const NameSchema = z.object({ name: z.string().trim().min(1) });
const SwitchSchema = z.object({ on: z.boolean(), /** The program that is gone, whose address is to be taken. */ instead: z.string().optional() });
const PageSchema = z.object({
  before: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});

export function apiRoutes(parts: {
  ports: Ports;
  devices: Devices;
  pairing: Pairing;
  /** Without `look`, somebody else has the door in hand. */
  reach: Pick<PhoneDoor, 'address'> & Partial<PhoneDoor>;
  /** The way in over the same Wi-Fi, the owner's alone. */
  wifi?: WifiDoor;
  live: Pick<Live, 'screens'>;
  cookie: string;
  gate: Pick<Gate, 'door' | 'keyFor'>;
  /** For a code that leads to another person's core; null: it is none of those. */
  letInElsewhere?(code: string, asked: Asked): Promise<Answered | null>;
}): Route[] {
  const { ports, devices, pairing, reach, wifi, live, cookie, gate, letInElsewhere } = parts;
  const { look, switchOn, switchOff } = reach;

  return [
    {
      // What a page needs to prove itself, first of all and again when it is refused. `now`: its own clock may be wrong.
      method: 'POST',
      path: '/api/door',
      for: 'anyone',
      run: ({ headers, isOverheard }) => ({ body: { door: gate.door, now: Date.now(), key: gate.keyFor({ headers }, isOverheard), program: ours, ...(isOverheard && { isOverheard }) } }),
    },
    {
      method: 'POST',
      path: '/api/pair',
      for: 'anyone',
      async run(asked, device) {
        const { body, isPage, address, userAgent, isOverheard } = asked;
        // The code may be meant for another device.
        if (device) return { body: { device: { id: device.id, name: device.name } } };
        const { code, name, proof } = check(PairSchema, body);
        // A program would get a token, for all to read.
        if (isOverheard && !isPage) throw notOverheard();
        const elsewhere = isOverheard ? null : await letInElsewhere?.(code, asked);
        if (elsewhere) return elsewhere;
        const paired = pairing.spend(code, (_, key) => devices.add(name ?? nameOfBrowser(userAgent), isPage, key), { proof, isOverheard });
        // One answer for wrong, used and too old.
        if (!paired) throw new Refusal(400, 'bad-code', 'This code does not work. Make a new one on your computer.');
        const { id, name: named, pageKey } = paired.device;
        // Who scanned it has the key already, and nobody on the way shall read it.
        const key = proof ? undefined : pageKey;
        // A page gets no hold of the token: nothing that runs in it could give it away. The cookie alone is worth nothing either.
        if (isPage) return { headers: { 'set-cookie': cookieFor(cookie, paired.token, address) }, body: { device: { id, name: named }, key } };
        return { body: { device: { id, name: named }, token: paired.token } };
      },
    },
    {
      method: 'POST',
      path: '/api/codes',
      for: 'computer',
      secret: true,
      async run({ address, body }, device) {
        const { way } = check(CodeSchema, body);
        const phone = reach.address();
        // Another program may have the address meanwhile, and a phone that scans it would end there.
        const isThere = way !== 'wifi' && phone !== null && (!look || (await look()).state === 'on');
        // Only where it was asked for: such a code cannot be typed, and at this computer's own address it opens nothing.
        const near = way === 'wifi' ? wifi?.address() : null;
        if (way === 'wifi' && !near) throw new Refusal(409, 'closed', 'The way in over Wi-Fi is closed.');
        const { code, until, shared } = pairing.make(device?.id ?? null, null, Boolean(near));
        // Behind the "#", which a browser never sends: so it stands in no log.
        const link = `${near ?? (isThere ? phone : address)}/#in=${code}${shared ? `&with=${shared}` : ''}`;
        return { body: { code, until, link, picture: renderSVG(link, { border: 4 }) } };
      },
    },
    {
      method: 'GET',
      path: '/api/devices',
      for: 'device',
      run(_, self) {
        const here = new Set(live.screens().map((screen) => screen.deviceId));
        const rung = new Set(ports.subscriptions.list().map((subscription) => subscription.deviceId));
        return {
          body: devices.list().map(({ id, name, createdAt, seenAt }) => ({
            id, name, createdAt, seenAt, here: here.has(id), rings: rung.has(id), self: id === self.id,
          })),
        };
      },
    },
    {
      method: 'POST',
      path: '/api/devices/:id',
      for: 'device',
      run({ params, body }) {
        if (!devices.name(params.id!, check(NameSchema, body).name)) throw noDevice();
        return {};
      },
    },
    {
      method: 'DELETE',
      path: '/api/devices/:id',
      for: 'device',
      run({ params, outlive, address }, self) {
        const signsOut = params.id === self.id;
        if (signsOut) outlive();
        if (!devices.remove(params.id!)) throw noDevice();
        return signsOut ? { headers: { 'set-cookie': cookieFor(cookie, null, address), 'clear-site-data': '"cache"' } } : {};
      },
    },
    {
      method: 'DELETE',
      path: '/api/devices',
      for: 'device',
      run(_, self) {
        devices.removeOthers(self.id);
        pairing.endAllBut(self.id);
        return {};
      },
    },
    {
      method: 'GET',
      path: '/api/chats/:id/items',
      for: 'device',
      async run({ params, query }) {
        const { before = null, limit } = check(PageSchema, Object.fromEntries(query));
        await ports.bring?.(params.id!);
        const page = ports.olderRows(params.id!, before, limit);
        if (!page) throw new Refusal(404, 'not-found', 'There is no such chat.');
        return { body: page };
      },
    },
    ...(look && switchOn && switchOff ? [
      { method: 'GET', path: '/api/reach', for: 'computer', run: async () => ({ body: await look() }) },
      { method: 'POST', path: '/api/reach', for: 'computer', run: async ({ body }) => {
        const { on, instead } = check(SwitchSchema, body);
        return { body: await (on ? switchOn(instead) : switchOff()) };
      } },
    ] satisfies Route[] : []),
    ...(wifi ? [
      { method: 'GET', path: '/api/wifi', for: 'computer', run: async () => ({ body: await wifi.look() }) },
      { method: 'POST', path: '/api/wifi', for: 'computer', run: async ({ body }) => ({ body: await wifi.turn(check(TurnSchema, body).on) }) },
    ] satisfies Route[] : []),
  ];
}

const noDevice = () => new Refusal(404, 'not-found', 'There is no such device.');
