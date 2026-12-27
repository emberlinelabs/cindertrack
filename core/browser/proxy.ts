import { createServer, request as send, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';

import type { RefusedHost } from '../../protocol/browser.ts';
import type { Way } from './rules.ts';

/** Says to who sees the answer that it is a no of ours, with the reason. A page could write it too, and would only speak ill of itself. */
export const refusedHeader = 'x-cindertrack-refused';

/** Chrome tells it which forms a page has, to fill them in. */
const notAsked = ['content-autofill.googleapis.com'];

export interface Refused {
  host: string;
  text: string;
  /** Left out when nobody can allow it. */
  refused?: RefusedHost;
}
export type Proxy = Awaited<ReturnType<typeof openProxy>>;

/**
 * The only way out of a browser: whatever a page starts, a frame, a worker, a WebSocket or a redirect, ends in a connection, and each one is
 * decided on here. The name is resolved here too, and the connection goes to the very address that was looked at.
 */
export async function openProxy(decide: (host: string, port: number) => Promise<Way>, onRefused: (refused: Refused) => void) {
  const server = createServer(pass);
  const sockets = new Set<Socket>();
  const keep = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket)).on('error', () => socket.destroy());
  };

  async function wayTo(host: string, port: number): Promise<Way> {
    if (notAsked.includes(host)) return { ok: false, code: 'closed', text: '' };
    const way = await decide(host, port);
    if (!way.ok && way.code !== 'no-such-name') onRefused({ host: `${host}:${port}`, text: way.text, refused: way.refused });
    return way;
  }

  /** `http:` comes as a request with its whole address. */
  async function pass(asked: IncomingMessage, answer: ServerResponse): Promise<void> {
    asked.on('error', () => {});
    answer.on('error', () => {});
    const url = URL.parse(asked.url ?? '');
    // A request for this server itself is nothing Chrome would send here.
    if (url?.protocol !== 'http:') return void answer.writeHead(400).end();
    try {
      const way = await wayTo(url.hostname, Number(url.port) || 80);
      if (!way.ok) {
        const reason = { 'content-type': 'text/plain; charset=utf-8', [refusedHeader]: encodeURIComponent(way.text) };
        return void answer.writeHead(way.code === 'no-such-name' ? 502 : 403, reason).end(way.text);
      }
      const { 'proxy-connection': _, 'proxy-authorization': __, ...headers } = asked.headers;
      const further = send({ host: url.hostname, port: url.port || 80, path: url.pathname + url.search, method: asked.method, headers, agent: false, lookup: only(way.addresses) });
      answer.on('close', () => further.destroy());
      further.on('error', (error) => {
        if (!answer.headersSent) answer.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        answer.end(`${url.host} does not answer: ${error.message}`);
      });
      further.on('response', (response) => {
        response.on('error', () => answer.destroy());
        answer.writeHead(response.statusCode!, response.statusMessage, response.rawHeaders);
        response.pipe(answer);
      });
      asked.pipe(further);
    } catch (error) {
      console.error(`The way to ${url.host} could not be looked at:`, error);
      answer.destroy();
    }
  }

  /** `https:` and every WebSocket come as a wish for a line, of which only the end is known. */
  server.on('connect', async (asked: IncomingMessage, line: Socket, first: Buffer) => {
    keep(line);
    const end = URL.parse(`http://${asked.url}`);
    try {
      // URL leaves out the port 80, and CONNECT always names one.
      const port = Number(end?.port) || 80;
      const way = end && (await wayTo(end.hostname, port));
      if (!way?.ok) return void line.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      const further = connect({ host: end!.hostname.replace(/^\[|\]$/g, ''), port, lookup: only(way.addresses) }, () => {
        line.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        further.write(first);
        further.pipe(line).pipe(further);
      });
      keep(further);
      further.on('close', () => line.destroy());
      line.on('close', () => further.destroy());
    } catch (error) {
      console.error(`The way to ${asked.url} could not be looked at:`, error);
      line.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  /** Ends the lines that stand: what they lead to may be closed by now. */
  const cut = () => {
    for (const socket of sockets) socket.destroy();
  };
  return {
    port,
    cut,
    close(): void {
      server.close();
      server.closeAllConnections();
      cut();
    },
  };
}

/** A look-up that knows only what was decided on. Node does not ask it for a host that is an address already, which then is the one looked at. */
const only =
  (addresses: string[]): LookupFunction =>
  (_host, options, done) => {
    const all = addresses.map((address) => ({ address, family: isIP(address) }));
    if (options.all) done(null, all);
    else done(null, all[0]!.address, all[0]!.family);
  };
