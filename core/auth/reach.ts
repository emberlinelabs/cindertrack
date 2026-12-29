import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { z } from 'zod';
import type { Ports } from '../live/ports.ts';

/** `network`: only devices in the person's own Tailscale network get to the address. `anywhere`: the whole internet does, by Tailscale Funnel. */
export type Way = 'network' | 'anywhere';

/** Whether a phone can reach this computer through Tailscale, and what is missing if not. */
export type Reach = Bare & {
  /** What the person chose. From outside nobody gets past our door unless it is `anywhere`. */
  way: Way;
  /** Whether the internet gets to `address` as Tailscale stands now, whatever was chosen. */
  isOpen: boolean;
  /** The app is open to the whole internet in a way that nobody here asked for. */
  funnel: boolean;
  /** This Tailscale does not mark what comes from outside, so the address cannot be opened to the internet with it. */
  tooOld?: true;
  /** The plain address still leads to a program of this computer that runs no more. It is taken from it only on the person's word. */
  gone?: { address: string; by: string };
};
type Bare =
  | { state: 'not-installed' }
  | { state: 'not-connected' }
  /** Tailscale's own page where it can be allowed. */
  | { state: 'not-allowed'; link: string }
  /** Other programs have every address we would take; they are left alone. */
  | { state: 'taken'; by: string; toEnd: string }
  | { state: 'off'; address: string }
  /** `toEnd` null: it was made in an open terminal and ends there. */
  | { state: 'on'; address: string; toEnd: string | null }
  | { state: 'failed'; words: string };

interface Looked {
  reach: Reach;
  /** The one that answered. */
  program: string;
  address: string | null;
  /** The port of that address. */
  door: number;
  /** The ports at which it leads here by now, made for good and not in an open terminal. */
  leads: number[];
}

/** Runs a program without a shell and without input, and gives what it said. Null: there is no such program. */
export type Run = (program: string, args: string[], within: number) => Promise<string | null>;

/** Whether nothing listens there. Only a plain refusal says so: what is slow may live. */
export type IsDead = (host: string, port: number) => Promise<boolean>;

/** The ports an address may have, the first that is free. */
const plain = 443;
const doors = [plain, 8443, 8444, 8445, 8446, 8447];
/** Tailscale opens no other to the internet. */
const doorsOf = { network: doors, anywhere: [plain, 8443, 10_000] };
const programs = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
const toAsk = 5_000;
const toSwitch = 10_000;
const namesPage = 'https://login.tailscale.com/admin/dns';

/** From this one on it marks what came through Funnel. An older one hands on any `Host`, and then what names this computer looks as if it came from here. */
const marksFrom = [1, 72] as const;
function isMarking(version = ''): boolean {
  const [, major, minor] = /^(\d+)\.(\d+)\./.exec(version) ?? [];
  return Number(major) > marksFrom[0] || (Number(major) === marksFrom[0] && Number(minor) >= marksFrom[1]);
}

const StatusSchema = z.object({
  Version: z.string().optional(),
  BackendState: z.string(),
  Self: z.object({ DNSName: z.string() }).nullish(),
  CertDomains: z.array(z.string()).nullish(),
});
const WaysSchema = z.object({
  TCP: z.record(z.string(), z.object({ HTTPS: z.boolean().optional(), TCPForward: z.string().optional() })).nullish(),
  Web: z.record(z.string(), z.object({ Handlers: z.record(z.string(), z.object({ Proxy: z.string().optional() })).nullish() })).nullish(),
  AllowFunnel: z.record(z.string(), z.boolean()).nullish(),
});
const ServeSchema = WaysSchema.extend({ Foreground: z.record(z.string(), WaysSchema).nullish() });
type Ways = z.infer<typeof WaysSchema>;

/**
 * `open`: the address while it is open to the internet, and `address` is null then. A version from before that has a weaker door and does not know this
 * address, so it refuses whoever names it. It looks at `Host` alone: a request that names this computer instead still comes to that door.
 */
const OwnSchema = z.object({ address: z.string().nullable(), port: z.number(), open: z.string().optional() });

export type PhoneDoor = ReturnType<typeof createReach>;

export function createReach(parts: { settings: Ports['settings']; port: number; run?: Run; isDead?: IsDead; /** Hears of another address, or of none. */ moved?(address: string | null): void; /** The address that was open to the internet is not any more. */ shut?(): void }) {
  const { settings, port, run = runProgram, isDead = refuses, moved, shut } = parts;
  /** The address the person switched on, and the port it was made for. */
  function own(): { address: string | null; port: number | null; way: Way } {
    const { address = null, port = null, open } = OwnSchema.safeParse(settings.get('reach')).data ?? {};
    return { address: open ?? address, port, way: open ? 'anywhere' : 'network' };
  }

  function keep(value: unknown): void {
    const before = own();
    settings.set('reach', value);
    const now = own();
    moved?.(now.address);
    if (before.way === 'anywhere' && (now.way !== 'anywhere' || now.address !== before.address)) shut?.();
  }
  const keepAs = (address: string | null, way: Way) => keep(way === 'anywhere' ? { address: null, open: address, port } : { address, port });

  /** `way`: the one that is wanted, for the ports it may have. */
  async function look(way = own().way): Promise<Looked> {
    const known = own();
    let program = '';
    let status: string | null = null;
    for (program of programs) if ((status = await run(program, ['status', '--json', '--peers=false'], toAsk)) !== null) break;
    const self = StatusSchema.safeParse(parse(status ?? '')).data;
    const looked = (state: Bare, address: string | null = null, funnel = false, door = plain, isOpen = false, leads: number[] = []): Looked => ({ reach: { ...state, way: known.way, isOpen, funnel, ...(self && !isMarking(self.Version) && { tooOld: true }) }, program, address, door, leads });
    if (status === null) return looked({ state: 'not-installed' });
    if (!self) return looked({ state: 'failed', words: inShort(status) });
    const name = self.Self?.DNSName.replace(/\.$/, '');
    if (self.BackendState !== 'Running' || !name) return looked({ state: 'not-connected' });

    const said = await run(program, ['serve', 'status', '--json'], toAsk);
    const serve = ServeSchema.safeParse(parse(said ?? '')).data;
    if (!serve) return looked({ state: 'failed', words: inShort(said) });

    const open = Object.values(serve.Foreground ?? {});
    const chosen = known.way === 'anywhere' && known.address ? `${name}:${new URL(known.address).port || plain}` : null;
    const funnel = [serve, ...open].some((ways) => isOpenToAll(ways, port, chosen));
    const addressAt = (door: number) => `https://${name}${door === plain ? '' : `:${door}`}`;
    const toEnd = (door: number) => `${program.includes('/') ? 'TAILSCALE_BE_CLI=1 ' : ''}${program} serve --https=${door} off`;
    /** What stands at this port, null when nothing does. */
    const wayAt = (door: number) => {
      const inTerminal = open.find((ways) => ways.TCP?.[door]);
      const ways = inTerminal ?? serve;
      const used = ways.TCP?.[door];
      if (!used) return null;
      const place = `${name}:${door}`;
      const handlers = ways.Web?.[place]?.Handlers ?? {};
      const target = handlers['/']?.Proxy;
      return { target, by: used.TCPForward ?? target ?? 'another program', inTerminal: Boolean(inTerminal), isWhole: Object.keys(handlers).length === 1, isOpen: Boolean(ways.AllowFunnel?.[place]) };
    };

    const mayBe = doorsOf[way];
    const every = [...new Set([...doors, ...doorsOf.anywhere])];
    const leads = every.filter((door) => { const its = wayAt(door); return its?.target && !its.inTerminal && leadsTo(its.target, port); });
    const knownDoor = every.find((door) => addressAt(door) === known.address) ?? plain;
    // The one that is known may be 10000 in either way; another may be one that cannot be open to the internet.
    for (const door of new Set([knownDoor, plain].filter((one) => way === 'network' || mayBe.includes(one)))) {
      const its = wayAt(door);
      const address = addressAt(door);
      if (its?.target && leadsTo(its.target, port)) {
        // Made by hand: the way is there, but this address is let in only once the person switches it on here.
        if (known.address !== address) return looked({ state: 'off', address }, address, funnel, door, its.isOpen, leads);
        return looked({ state: 'on', address, toEnd: its.inTerminal ? null : toEnd(door) }, address, funnel, door, its.isOpen, leads);
      }
    }

    const before = wayAt(knownDoor);
    const wasOurs = before?.target && !before.inTerminal && known.port !== null && leadsTo(before.target, known.port);
    const free = wasOurs && mayBe.includes(knownDoor) ? knownDoor : await firstFree(mayBe, (door) => wayAt(door) !== null);
    const address = addressAt(free ?? plain);
    if (!self.CertDomains?.includes(name)) return looked({ state: 'not-allowed', link: namesPage }, address, funnel, free ?? plain);
    const first = wayAt(plain);
    const isGone = free !== plain && first?.target && first.isWhole && !first.inTerminal && !first.isOpen && (await isDeadHere(first.target));
    const found = looked(free === null ? { state: 'taken', by: first!.by, toEnd: toEnd(plain) } : { state: 'off', address }, address, funnel, free ?? plain, false, leads);
    if (isGone && way === 'network') found.reach.gone = { address: addressAt(plain), by: first.target! };
    return found;
  }

  /** Beside what Tailscale serves, a program of this computer may listen at a port itself: that one is left to it too. */
  async function firstFree(among: number[], isServed: (door: number) => boolean): Promise<number | null> {
    for (const door of among) if (!isServed(door) && (door === plain || (await isDead('127.0.0.1', door)))) return door;
    return null;
  }

  async function isDeadHere(target: string): Promise<boolean> {
    const url = URL.parse(target);
    const host = url?.hostname.replace(/^\[|\]$/g, '') ?? '';
    if (!url || !['127.0.0.1', 'localhost', '::1'].includes(host)) return false;
    return isDead(host, Number(url.port) || (url.protocol.startsWith('https') ? 443 : 80));
  }

  let turns: Promise<unknown> = Promise.resolve();
  /** One switch after the other: of two at once each would take for settled what the other has half done. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const its = turns.then(work);
    turns = its.catch(() => {});
    return its;
  }
  let closes = 0;
  /** On our side, in this very moment: whatever Tailscale can do now, and though it leaves lines open, nobody gets in from outside any more. */
  function shutNow(): Way {
    const { address, way } = own();
    closes++;
    if (way === 'anywhere') keepAs(address, 'network');
    return way;
  }

  return {
    /** Changes nothing. */
    look: async (): Promise<Reach> => (await look()).reach,
    /** The address to let in besides those of this computer. */
    address: (): string | null => own().address,
    /** Whether the person has opened that address to the internet. Whether it is, Tailscale alone knows. */
    isOpen: (): boolean => own().way === 'anywhere',
    /** `instead`: the program that is gone, as the person saw it, whose address is to be taken. */
    switchOn(instead?: string, way: Way = 'network'): Promise<Reach> {
      if (way === 'network') shutNow();
      const pressedAt = closes;
      /** It was closed after this was pressed: then that holds. */
      const isLate = () => way === 'anywhere' && closes !== pressedAt;
      return inTurn(async () => {
        const last = own();
        const { reach: before, program, address: free, door: freeDoor, leads } = await look(way);
        const { gone } = before;
        const isSo = before.state === 'on' && before.way === way && before.isOpen === (way === 'anywhere');
        if (way === 'anywhere' && (before.tooOld || isLate())) return (await look()).reach;
        if (instead !== undefined ? gone?.by !== instead : isSo || !['off', 'not-allowed', 'on'].includes(before.state)) return before;
        const { address, door } = instead !== undefined ? { address: gone!.address, door: plain } : { address: free, door: freeDoor };
        const old = settings.get('reach');
        // Kept before it is open: whoever is first there finds the stricter door.
        keepAs(address, way);
        const said = await run(program, [way === 'anywhere' ? 'funnel' : 'serve', '--bg', `--https=${door}`, `http://127.0.0.1:${port}`], toSwitch);
        // What counts is how things stand now: the command may have waited for a permission that came, or ended well and done nothing.
        const { reach: after } = await look();
        if (after.state === 'on' && after.isOpen === (way === 'anywhere')) {
          // Not every port can be open to the internet. Where the address became another for that, the one before would still lead here.
          const left = leads.find((one) => one !== door && last.address === `https://${new URL(address!).hostname}${one === plain ? '' : `:${one}`}`);
          if (left) await run(program, ['serve', `--https=${left}`, 'off'], toSwitch);
          return after;
        }
        if (!isLate()) keep(old);
        const { way: chosen, isOpen, funnel } = (await look()).reach;
        const link = said?.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
        return { ...(link ? { state: 'not-allowed', link } : { state: 'failed', words: inShort(said) }), way: chosen, isOpen, funnel };
      });
    },
    switchOff(): Promise<Reach> {
      const way = shutNow();
      return inTurn(async () => {
        const { reach: before, program, door } = await look();
        // Tailscale may be signed out or gone. When it is back, what was open to the internet is asked for by nobody any more.
        if (before.state !== 'on' && way !== 'anywhere') return before;
        if (before.state === 'on' && before.toEnd) {
          const said = await run(program, ['serve', `--https=${door}`, 'off'], toSwitch);
          const { reach: after } = await look();
          if (after.state === 'on') return { state: 'failed', words: inShort(said), way: after.way, isOpen: after.isOpen, funnel: after.funnel };
        }
        keepAs(null, 'network');
        return (await look()).reach;
      });
    },
  };
}

const inShort = (words: string | null) => words?.slice(0, 500) || 'Tailscale did not answer.';

function isOurs(target: string, port: number): boolean {
  const url = URL.parse(target);
  return url !== null && ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === String(port);
}
const leadsTo = (target: string, port: number) => isOurs(target, port) && URL.parse(target)?.pathname === '/';

/** `chosen`: the place that the person has opened, which is no surprise. One that hands bytes on as they are lays no mark on them, so it is one even there. */
function isOpenToAll(ways: Ways, port: number, chosen: string | null): boolean {
  return Object.entries(ways.AllowFunnel ?? {}).some(([place, open]) => {
    const bare = ways.TCP?.[place.split(':').at(-1)!]?.TCPForward;
    if (open && bare && isOurs(`http://${bare}`, port)) return true;
    const targets = Object.values(ways.Web?.[place]?.Handlers ?? {}).map((handler) => handler.Proxy ?? '');
    return open && place !== chosen && targets.some((target) => isOurs(target, port));
  });
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const runProgram: Run = (program, args, within) =>
  new Promise((resolve) => {
    // The program inside the Mac app opens a window instead of answering, unless it is told that it is a command.
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: within, env: { ...process.env, TAILSCALE_BE_CLI: '1' } });
    let out = '';
    let errors = '';
    child.stdout.on('data', (data) => (out += data));
    child.stderr.on('data', (data) => (errors += data));
    child.on('error', () => resolve(null));
    child.on('close', () => resolve((out || errors).trim()));
  });

const refuses: IsDead = (host, port) =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    const end = (isRefused: boolean) => {
      socket.destroy();
      resolve(isRefused);
    };
    socket.setTimeout(1_000, () => end(false));
    socket.on('connect', () => end(false));
    socket.on('error', (error: NodeJS.ErrnoException) => end(error.code === 'ECONNREFUSED'));
  });
