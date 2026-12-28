import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { isIP } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import type { Duplex } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import type { Ports } from '../live/ports.ts';

/**
 * The way in for a phone in the same Wi-Fi, without a program on it. What goes over it can be read by whoever listens there, so the gate asks for more
 * on this way (`gate.ts`), and it is open only in networks the person has named.
 */
export type Wifi =
  | { state: 'no-network' }
  /** Its router could not be told: opened here, it would be open in others too. */
  | { state: 'not-known' }
  | { state: 'off' | 'on'; address: string }
  | { state: 'failed'; words: string };

/** `id`: the card of its router, the same in the same network whatever address this computer has got there. Null: nobody could tell it. */
export interface Network { ip: string; id: string | null }

const KeptSchema = z.object({ networks: z.array(z.string()) });
const row = 'wifi';
/** A laptop is carried to another network while it sleeps. */
const lookEvery = 20_000;

export type WifiDoor = ReturnType<typeof createWifi>;
export function createWifi({ settings, http, port, networkNow = findNetwork, every = lookEvery }: {
  settings: Ports['settings'];
  /** Answers what comes in here too. */
  http: Server;
  port: number;
  networkNow?: () => Promise<Network | null>;
  every?: number;
}) {
  const allowed = () => KeptSchema.safeParse(settings.get(row)).data?.networks ?? [];
  let open: { server: Server; ip: string; id: string; lines: Set<Duplex> } | null = null;
  let words: string | null = null;
  let isClosed = false;
  /** One look after the other: two at once would both open. */
  let last: Promise<Wifi> = Promise.resolve({ state: 'no-network' });

  function shut(): void {
    // A live line has left the server and would go on without it.
    for (const line of open?.lines ?? []) line.destroy();
    open?.server.close();
    open = null;
  }

  async function openAt(ip: string, id: string): Promise<void> {
    const server = createServer({ keepAliveTimeout: http.keepAliveTimeout });
    const lines = new Set<Duplex>();
    server.on('connection', (line) => void lines.add(line.once('close', () => lines.delete(line))));
    server.on('request', (request, response) => void http.emit('request', request, response));
    server.on('upgrade', (request, line, head) => void http.emit('upgrade', request, line, head));
    // Only at this one address: not at those of a VPN, of virtual machines or of a cable beside it.
    const failed = await new Promise<Error | null>((resolve) => server.once('error', resolve).listen(port, ip, () => resolve(null)));
    words = failed?.message ?? null;
    if (failed) return;
    server.on('error', (error) => console.error('The way in over Wi-Fi:', error));
    open = { server, ip, id, lines };
    if (isClosed) shut();
  }

  async function settle(): Promise<Wifi> {
    const network = isClosed ? null : await networkNow().catch(() => null);
    const id = network?.id ?? null;
    const isWanted = !isClosed && id !== null && allowed().includes(id);
    if (open && (!isWanted || open.ip !== network!.ip || open.id !== id)) shut();
    if (isWanted && !open) await openAt(network!.ip, id);
    if (!network) return { state: 'no-network' };
    if (id === null) return { state: 'not-known' };
    if (isWanted && !open) return { state: 'failed', words: words ?? '' };
    return { state: open ? 'on' : 'off', address: addressAt(network.ip) };
  }
  const after = (work: () => Promise<Wifi>): Promise<Wifi> => (last = last.then(work, work));
  const look = (): Promise<Wifi> => after(settle);
  const addressAt = (ip: string) => `http://${ip}:${port}`;

  const timer = setInterval(() => { if (open || allowed().length > 0) void look(); }, every).unref();
  if (allowed().length > 0) void look();

  return {
    look,
    /** Null while nobody can come in this way. */
    address: (): string | null => (open ? addressAt(open.ip) : null),
    /** For the network this computer is in now; the others stay as they are. What is open is closed also where the network cannot be told any more. */
    turn: (on: boolean): Promise<Wifi> => after(async () => {
      const id = (on ? null : open?.id) ?? (await networkNow().catch(() => null))?.id;
      if (id) {
        const others = allowed().filter((one) => one !== id);
        settings.set(row, { networks: on ? [...others, id] : others });
      }
      return settle();
    }),
    close(): void {
      isClosed = true;
      clearInterval(timer);
      shut();
    },
  };
}

const isPrivate = (ip: string) => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
type Interfaces = Partial<Record<string, NetworkInterfaceInfo[]>>;
/** A way out, the first one first. `by`: the interface it goes over, by its name or its own address. */
export interface Router { ip: string; by: string; card: string | null }

/** The home network of this computer: the first way out over a card of its own with a private address. Without a router there is none. */
export function networkIn(interfaces: Interfaces, routers: readonly Router[]): (Network & { router: string }) | null {
  const own = Object.entries(interfaces).flatMap(([name, its = []]) =>
    its.filter(({ family, internal, address, mac }) => family === 'IPv4' && !internal && isPrivate(address) && !/^(?:00:){5}00$/.test(mac)).map(({ address }) => ({ name, address })));
  for (const { ip, by, card } of routers) {
    const found = own.find(({ name, address }) => name === by || address === by);
    if (found) return { ip: found.address, id: card, router: ip };
  }
  return null;
}

const cardOf = (text: string | undefined): string | null => {
  const parts = text?.split(/[:-]/) ?? [];
  return parts.length === 6 && parts.every((part) => /^[0-9a-f]{1,2}$/i.test(part)) && parts.some((part) => Number.parseInt(part, 16) > 0) ? parts.map((part) => part.toLowerCase().padStart(2, '0')).join(':') : null;
};
const rowsOf = (text: string) => text.split('\n').map((line) => line.trim().split(/\s+/));

/** What `netstat -rn -f inet` of a Mac says: the ways out, and below them the cards of the routers. One of a second rank has an `I` among its signs. */
export function routersOfMac(table: string): Router[] {
  const rows = rowsOf(table);
  return rows.filter(([to, ip = '', , by]) => to === 'default' && by && isIP(ip))
    .toSorted(([, , a = ''], [, , b = '']) => Number(a.includes('I')) - Number(b.includes('I')))
    .map(([, ip, , by]) => ({ ip: ip!, by: by!, card: cardOf(rows.find(([to, , , at]) => to === ip && at === by)?.[1]) }));
}

/** The same out of `/proc/net/route` and `/proc/net/arp`. An address is written there with its last part first; of several ways the one with the smallest number is taken. */
export function routersOfLinux(routes: string, cards: string): Router[] {
  const known = rowsOf(cards);
  return rowsOf(routes).filter(([, to, ip]) => to === '00000000' && ip && ip !== '00000000').toSorted((a, b) => Number(a[6]) - Number(b[6])).map(([by, , turned]) => {
    const ip = turned!.match(/../g)!.toReversed().map((part) => Number.parseInt(part, 16)).join('.');
    return { ip, by: by!, card: cardOf(known.find(([its, , , , , at]) => its === ip && at === by)?.[3]) };
  });
}

/** And out of `route print -4 0.0.0.0` and `arp -a` of Windows, whose words are in the language of the computer: only the numbers are read. */
export function routersOfWindows(routes: string, cards: string): Router[] {
  const known = cards.split(/\n(?=\S)/).map((part) => rowsOf(part));
  return rowsOf(routes).filter(([to, mask, ip = '', by = '']) => to === '0.0.0.0' && mask === '0.0.0.0' && isIP(ip) && isIP(by)).toSorted((a, b) => Number(a[4]) - Number(b[4]))
    .map(([, , ip, by]) => ({ ip: ip!, by: by!, card: cardOf(known.find(([head = []]) => head.includes(by!))?.find(([its]) => its === ip)?.[1]) }));
}

const readers: Partial<Record<NodeJS.Platform, () => Promise<Router[]>>> = {
  darwin: async () => routersOfMac(await said('/usr/sbin/netstat', ['-rn', '-f', 'inet'])),
  linux: async () => routersOfLinux(await textOf('/proc/net/route'), await textOf('/proc/net/arp')),
  win32: async () => routersOfWindows(await said('route', ['print', '-4', '0.0.0.0']), await said('arp', ['-a'])),
};
async function findNetwork(): Promise<Network | null> {
  const read = async () => networkIn(networkInterfaces(), (await readers[process.platform]?.()) ?? []);
  const found = await read();
  if (!found || found.id) return found;
  // The system forgets the card of a router it has not spoken with for a while. A word to it, that nobody there takes, and it asks again.
  const word = createSocket('udp4');
  await new Promise<void>((resolve) => word.once('error', () => resolve()).send('', 9, found.router, () => resolve()));
  word.close();
  await pause(300);
  return read();
}
const textOf = (file: string) => readFile(file, 'utf8').catch(() => '');
const said = (program: string, words: string[]) => new Promise<string>((resolve) => execFile(program, words, { timeout: 5_000, windowsHide: true }, (_, text) => resolve(text)));
