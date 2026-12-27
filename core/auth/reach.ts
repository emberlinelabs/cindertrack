import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { z } from 'zod';
import type { Ports } from '../live/ports.ts';

/** Whether a phone can reach this computer over the person's own Tailscale network, and what is missing if not. */
export type Reach = Bare & {
  /** The app is open to the whole internet, which nobody here asked for. */
  funnel: boolean;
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
}

/** Runs a program without a shell and without input, and gives what it said. Null: there is no such program. */
export type Run = (program: string, args: string[], within: number) => Promise<string | null>;

/** Whether nothing listens there. Only a plain refusal says so: what is slow may live. */
export type IsDead = (host: string, port: number) => Promise<boolean>;

/** The ports an address may have, the first that is free. */
const plain = 443;
const doors = [plain, 8443, 8444, 8445, 8446, 8447];
const programs = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
const toAsk = 5_000;
const toSwitch = 10_000;
const namesPage = 'https://login.tailscale.com/admin/dns';

const StatusSchema = z.object({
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

const OwnSchema = z.object({ address: z.string().nullable(), port: z.number() });

export type PhoneDoor = ReturnType<typeof createReach>;

export function createReach(parts: { settings: Ports['settings']; port: number; run?: Run; isDead?: IsDead; /** Hears of another address, or of none. */ moved?(address: string | null): void }) {
  const { settings, port, run = runProgram, isDead = refuses, moved } = parts;
  /** The address the person switched on, and the port it was made for. */
  const own = () => OwnSchema.safeParse(settings.get('reach')).data ?? { address: null, port: null };

  const keep = (value: unknown) => {
    settings.set('reach', value);
    moved?.(own().address);
  };

  async function look(): Promise<Looked> {
    let program = '';
    let status: string | null = null;
    for (program of programs) if ((status = await run(program, ['status', '--json', '--peers=false'], toAsk)) !== null) break;
    const looked = (state: Bare, address: string | null = null, funnel = false, door = plain): Looked => ({ reach: { ...state, funnel }, program, address, door });
    if (status === null) return looked({ state: 'not-installed' });
    const self = StatusSchema.safeParse(parse(status)).data;
    if (!self) return looked({ state: 'failed', words: inShort(status) });
    const name = self.Self?.DNSName.replace(/\.$/, '');
    if (self.BackendState !== 'Running' || !name) return looked({ state: 'not-connected' });

    const said = await run(program, ['serve', 'status', '--json'], toAsk);
    const serve = ServeSchema.safeParse(parse(said ?? '')).data;
    if (!serve) return looked({ state: 'failed', words: inShort(said) });

    const open = Object.values(serve.Foreground ?? {});
    const funnel = [serve, ...open].some((ways) => isOpenToAll(ways, port));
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

    const known = own();
    const knownDoor = doors.find((door) => addressAt(door) === known.address) ?? plain;
    for (const door of new Set([knownDoor, plain])) {
      const way = wayAt(door);
      const address = addressAt(door);
      if (way?.target && leadsTo(way.target, port)) {
        // Made by hand: the way is there, but this address is let in only once the person switches it on here.
        if (known.address !== address) return looked({ state: 'off', address }, address, funnel, door);
        return looked({ state: 'on', address, toEnd: way.inTerminal ? null : toEnd(door) }, address, funnel, door);
      }
    }

    const before = wayAt(knownDoor);
    const wasOurs = before?.target && !before.inTerminal && known.port !== null && leadsTo(before.target, known.port);
    const free = wasOurs ? knownDoor : await firstFree((door) => wayAt(door) !== null);
    const address = addressAt(free ?? plain);
    if (!self.CertDomains?.includes(name)) return looked({ state: 'not-allowed', link: namesPage }, address, funnel, free ?? plain);
    const first = wayAt(plain);
    const isGone = free !== plain && first?.target && first.isWhole && !first.inTerminal && !first.isOpen && (await isDeadHere(first.target));
    const found = looked(free === null ? { state: 'taken', by: first!.by, toEnd: toEnd(plain) } : { state: 'off', address }, address, funnel, free ?? plain);
    if (isGone) found.reach.gone = { address: addressAt(plain), by: first.target! };
    return found;
  }

  /** Beside what Tailscale serves, a program of this computer may listen at a port itself: that one is left to it too. */
  async function firstFree(isServed: (door: number) => boolean): Promise<number | null> {
    for (const door of doors) if (!isServed(door) && (door === plain || (await isDead('127.0.0.1', door)))) return door;
    return null;
  }

  async function isDeadHere(target: string): Promise<boolean> {
    const url = URL.parse(target);
    const host = url?.hostname.replace(/^\[|\]$/g, '') ?? '';
    if (!url || !['127.0.0.1', 'localhost', '::1'].includes(host)) return false;
    return isDead(host, Number(url.port) || (url.protocol.startsWith('https') ? 443 : 80));
  }

  return {
    /** Changes nothing. */
    look: async (): Promise<Reach> => (await look()).reach,
    /** The address to let in besides those of this computer. */
    address: (): string | null => own().address,
    /** `instead`: the program that is gone, as the person saw it, whose address is to be taken. */
    async switchOn(instead?: string): Promise<Reach> {
      const looked = await look();
      const { reach: before, program } = looked;
      const { gone } = before;
      if (instead !== undefined ? gone?.by !== instead : before.state !== 'off' && before.state !== 'not-allowed') return before;
      const { address, door } = instead !== undefined ? { address: gone!.address, door: plain } : looked;
      const old = settings.get('reach');
      keep({ address, port: port });
      const said = await run(program, ['serve', '--bg', `--https=${door}`, `http://127.0.0.1:${port}`], toSwitch);
      // What counts is how things stand now: the command may have waited for a permission that came, or ended well and done nothing.
      const { reach: after } = await look();
      if (after.state === 'on') return after;
      keep(old);
      const link = said?.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
      if (link) return { state: 'not-allowed', link, funnel: after.funnel };
      return { state: 'failed', words: inShort(said), funnel: after.funnel };
    },
    async switchOff(): Promise<Reach> {
      const { reach: before, program, door } = await look();
      if (before.state !== 'on') return before;
      if (before.toEnd) {
        const said = await run(program, ['serve', `--https=${door}`, 'off'], toSwitch);
        const { reach: after } = await look();
        if (after.state === 'on') return { state: 'failed', words: inShort(said), funnel: after.funnel };
      }
      keep({ address: null, port: port });
      return (await look()).reach;
    },
  };
}

const inShort = (words: string | null) => words?.slice(0, 500) || 'Tailscale did not answer.';

function isOurs(target: string, port: number): boolean {
  const url = URL.parse(target);
  return url !== null && ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === String(port);
}
const leadsTo = (target: string, port: number) => isOurs(target, port) && URL.parse(target)?.pathname === '/';

function isOpenToAll(ways: Ways, port: number): boolean {
  return Object.entries(ways.AllowFunnel ?? {}).some(([place, open]) => {
    const targets = Object.values(ways.Web?.[place]?.Handlers ?? {}).map((handler) => handler.Proxy ?? '');
    return open && targets.some((target) => isOurs(target, port));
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
