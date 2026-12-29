// A house whose address is open to the internet, by a Tailscale of our own, and somebody who comes to it from there as Funnel hands him on.
import { createHmac, randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { openHouse, type Ask } from '../../tests/house.ts';
import type { Run } from '../reach.ts';

export const name = 'mac.example.ts.net';
export const outside = `https://${name}`;
/** What Tailscale's proxy lays on a request that came through Funnel (`addTailscaleIdentityHeaders` and `addProxyForwardedHeaders` in its `serve.go`). */
export const marked = { host: name, 'x-forwarded-for': '203.0.113.7', 'x-forwarded-host': name, 'x-forwarded-proto': 'https', 'tailscale-funnel-request': '?1' };
/** And on one of a device in the person's own network. */
export const inNetwork = { host: name, 'x-forwarded-for': '100.101.2.3', 'x-forwarded-host': name, 'x-forwarded-proto': 'https' };

/** Serves what its commands say, at one port. */
export function tail(): { run: Run; calls: string[]; ways: { target: string; isOpen: boolean; door: string } | null } {
  const its = {
    calls: [] as string[],
    ways: null as { target: string; isOpen: boolean; door: string } | null,
    run: (async (_, args) => {
      if (args[0] === 'status') return JSON.stringify({ Version: '1.106.7-t6e0a772fa', BackendState: 'Running', Self: { DNSName: `${name}.` }, CertDomains: [name] });
      if (args[1] === 'status') {
        if (!its.ways) return '{}';
        const { door, target, isOpen } = its.ways;
        return JSON.stringify({ TCP: { [door]: { HTTPS: true } }, Web: { [`${name}:${door}`]: { Handlers: { '/': { Proxy: target } } } }, ...(isOpen && { AllowFunnel: { [`${name}:${door}`]: true } }) });
      }
      its.calls.push(args.join(' '));
      its.ways = args.at(-1) === 'off' ? null : { target: args.at(-1)!, isOpen: args[0] === 'funnel', door: /--https=(\d+)/.exec(args.join(' '))![1]! };
      return '';
    }) as Run,
  };
  return its;
}

export async function openOutside(options: Parameters<typeof openHouse>[0] = {}) {
  const tailscale = tail();
  const house = await openHouse({ ...options, run: tailscale.run });
  const { token, id } = await house.pair('Mac');
  const own = (where: string, ask: Ask = {}) => house.ask(where, { ...ask, token });
  const opened = await own('/api/reach', { method: 'POST', body: { on: true, way: 'anywhere' } });
  /** As a page of a phone that is anywhere asks. */
  const far = (where: string, { headers, ...ask }: Ask = {}) => house.ask(where, { ...ask, headers: { ...marked, ...(ask.method && ask.method !== 'GET' && { origin: outside, 'content-type': 'application/json' }), ...headers } });
  const code = async (): Promise<string> => (await own('/api/codes', { method: 'POST', body: {} })).body.code;
  const newTicket = () => randomBytes(32).toString('base64url');
  const pair = (body: { code?: string; ticket?: string }, headers: Record<string, string> = {}) => far('/api/pair', { method: 'POST', body, headers });
  const asked = async () => (await own('/api/knocks')).body as { open: { id: string; name: string; words: string; until: number }[]; closedUntil: number | null };
  const answer = (knock: string, isLetIn: boolean) => own(`/api/knocks/${knock}`, { method: 'POST', body: { isLetIn } });
  /** What a page that was let in shows, for one line or request. */
  async function shows({ headers, body }: Awaited<ReturnType<typeof pair>>) {
    const cookie = headers['set-cookie']![0]!.split(';')[0]!;
    const { door } = (await far('/api/door', { method: 'POST', headers: { cookie } })).body;
    return { cookie, 'x-cindertrack-proof': createHmac('sha256', body.key).update(`door ${door}`).digest('hex') };
  }
  return {
    house, tailscale, token, id, own, opened, far, code, newTicket, pair, asked, answer, shows,
    /** The whole way: a code, the question, a yes, and what the page has then. */
    async letIn() {
      const ticket = newTicket();
      await pair({ code: await code(), ticket });
      await answer((await asked()).open[0]!.id, true);
      const paired = await pair({ ticket });
      return { ticket, paired, id: paired.body.device.id as string, headers: await shows(paired) };
    },
    /** The first word on a line, or how it was refused. */
    line: (where: string, headers: Record<string, string>, first?: object) => new Promise<{ said: string; socket: WebSocket }>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${house.port}${where}`, { headers: { ...marked, origin: outside, ...headers } });
      if (first) socket.on('open', () => socket.send(JSON.stringify(first)));
      socket.on('message', (data) => { const { type, error } = JSON.parse(String(data)); resolve({ said: error?.code ?? type, socket }); });
      socket.on('error', (error) => resolve({ said: error.message, socket }));
    }),
  };
}
