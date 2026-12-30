import { Agent, createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { stripVTControlCharacters } from 'node:util';
import { Refusal } from '../refusal.ts';
import { askOver } from './ask.ts';

/** A tunnel for a while, to a port of the machine's own `localhost`. */
export interface Tunnel {
  socketPath: string;
  end(): Promise<void>;
}

const own = ['localhost', '127.0.0.1', '[::1]'];
const waits = /redirect_uri(?:=|%3D)http(?::|%3A)(?:\/|%2F){2}(localhost|127\.0\.0\.1|(?:\[|%5B)(?::|%3A){2}1(?:\]|%5D))(?::|%3A)(\d{1,5})(?!\d)/gi;

/**
 * Where an agent waits for the browser to come back from its sign-in: a port of its own computer, which it names in the address it prints for the
 * person. Null: it waits nowhere, and takes a code instead or asks its maker by itself.
 */
export function waitsAt(printed: string): URL | null {
  const [, host = '', port] = [...stripVTControlCharacters(printed).matchAll(waits)].at(-1) ?? [];
  return Number(port) >= 1024 && Number(port) <= 65_535 ? new URL(`http://${decodeURIComponent(host)}:${port}/`) : null;
}

export type Callback = Awaited<ReturnType<typeof openCallback>>;

/**
 * The same port on this computer, where the person's browser is, for as long as they sign in. It is no open tunnel: a browser hands the cookies of
 * `localhost` to every port of it, ours too, and would run what that computer sends as a page of this one. So it takes a plain `GET` and nothing else,
 * leaves out all that says who asks, and what comes back can only be read.
 */
export async function openCallback(at: URL, tunnelTo: (port: number) => Promise<Tunnel>) {
  const port = Number(at.port);
  const tunnel = await tunnelTo(port);
  const way = { socketPath: tunnel.socketPath, agent: new Agent() };
  const names = own.map((name) => `${name}:${port}`);
  const askThere = (path: string, host: string) =>
    askOver(way, { method: 'GET', path, headers: { host, accept: 'text/html,*/*;q=0.8' }, timeout: 120_000 }, () => new Refusal(502, 'machine-away', 'The sign-in over there did not answer.'));

  /** To a page of the same sign-in or of its maker, not to something else on this computer or in its network. */
  function leadsOn(to: string, host: string): boolean {
    const url = URL.parse(to, `http://${host}`);
    return url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && url.host === host));
  }
  async function pass(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const host = request.headers.host ?? '';
    if (request.method !== 'GET' || !request.url!.startsWith('/') || !names.includes(host)) return void response.writeHead(403).end();
    const answer = await askThere(request.url!, host).catch(() => null);
    if (!answer) return void response.writeHead(502).end();
    const { location, 'content-type': type } = answer.headers;
    response.writeHead(answer.statusCode!, {
      ...(type && { 'content-type': type }), ...(location && leadsOn(location, host) && { location }),
      'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:", 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
    });
    answer.pipe(response);
  }

  const server = createServer((request, response) => void pass(request, response));
  // Another program has it here, such as the same agent that signs in on this computer: then the person brings the address (`visit`).
  const isOpen = await new Promise<boolean>((resolve) => server.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => resolve(true)));
  return {
    address: at.href,
    isOpen,
    /** The address at which the browser ended on a device where nothing listens. It is asked over there, as if it had come back by itself. */
    async visit(address: string): Promise<void> {
      const url = URL.parse(address.trim());
      if (url?.protocol !== 'http:' || !names.includes(url.host)) throw new Refusal(400, 'other-address', `This is not where the sign-in ends. That address begins with ${at.href}`);
      const answer = await askThere(`${url.pathname}${url.search}`, url.host);
      answer.resume();
      if (answer.statusCode! >= 400) throw new Refusal(409, 'not-taken', 'The agent did not take this address. Begin the sign-in again.');
    },
    close(): void {
      server.close();
      way.agent.destroy();
      void tunnel.end();
    },
  };
}

/** A sign-in that nobody ends is over at last: its codes are worth nothing by then. */
const longest = 15 * 60_000;
const mostKept = 16 * 1024;

/**
 * Looks on while an agent of a machine signs in, and opens the port it waits on. One at a time: a new one takes the place of the one before.
 * shortcut: it ends with this process, and the person begins the sign-in again; keep it on disk once that happens to somebody.
 */
export function createSignIns(tunnelTo: (port: number) => Promise<Tunnel>, told: () => void, /** A page went away without a word, and nobody sees that terminal any more. */ left: (shellId: string) => void) {
  let shell: string | null = null;
  let callback: Callback | null = null;
  /** Where the agent waits: it is being opened, stands open, or comes back after a break. */
  let at: URL | null = null;
  let late: NodeJS.Timeout | undefined;

  function drop(): void {
    const its = callback;
    callback = null;
    its?.close();
    if (its) told();
  }
  function end(): void {
    clearTimeout(late);
    shell = at = null;
    drop();
  }

  async function open(wanted: URL): Promise<void> {
    const mine = shell;
    drop();
    at = wanted;
    const next = await openCallback(wanted, tunnelTo).catch((error) => {
      console.error('The port a sign-in waits on could not be reached:', error);
      return null;
    });
    // It is over by now, or waits on another one.
    if (mine !== shell || at !== wanted || callback) return void next?.close();
    callback = next;
    if (next) told();
  }

  return {
    /** From now on, until its terminal closes. */
    begin(shellId: string): void {
      if (shell !== null) left(shell);
      end();
      shell = shellId;
      late = setTimeout(end, longest);
      late.unref();
    },
    /** Hears what a window on a terminal over there is told. Null: nobody signs in in it. */
    window(shellId: string): ((bytes: Buffer) => void) | null {
      if (shellId !== shell) return null;
      if (at && !callback) void open(at);
      let printed = '';
      return (bytes) => {
        if (shellId !== shell) return;
        printed = (printed + bytes.toString()).slice(-mostKept);
        const found = waitsAt(printed);
        if (found && found.href !== at?.href) void open(found);
      };
    },
    over: (shellId: string): void => void (shellId === shell && end()),
    /** The line broke. The agent over there still waits, so the port comes back with the next window on its terminal. */
    drop,
    now: (): { address: string; isOpen: boolean } | null => callback && { address: callback.address, isOpen: callback.isOpen },
    async visit(address: string): Promise<void> {
      if (!callback) throw new Refusal(409, 'no-sign-in', 'No sign-in waits for an address.');
      await callback.visit(address);
    },
    close: end,
  };
}
