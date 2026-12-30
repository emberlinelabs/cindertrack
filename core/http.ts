import { readFile } from 'node:fs/promises';
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, RequestListener, ServerResponse } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { z } from 'zod';
import type { Keys } from './api/keys.ts';
import type { Devices } from './auth/devices.ts';
import { stranger } from './auth/far.ts';
import { notOverheard, type Gate, type Visitor } from './auth/gate.ts';
import type { Device } from './live/ports.ts';
import { piecesOf } from './pieces.ts';
import { Refusal } from './refusal.ts';
import { refusalFor } from './retry.ts';
import type { ApiKey } from './store/api.ts';
import { faultsIn } from '../protocol/fault.ts';

export interface Asked extends Visitor {
  params: Record<string, string>;
  query: URLSearchParams;
  /** What was sent as JSON, not checked yet; undefined when nothing was. */
  body: unknown;
  /** What is being sent, for a route that takes a `stream` and reads it itself. */
  sent: Readable;
  headers: IncomingHttpHeaders;
  userAgent: string | undefined;
  /** Nobody waits for the answer any more. */
  gone: AbortSignal;
  /** Lets this answer go out although its own device is being taken off, or the way it came is being closed. */
  outlive(): void;
  /** With which a program asks; always there for a route that is for a `key`, and only there. */
  key?: ApiKey;
}
export interface Answered {
  status?: number;
  headers?: OutgoingHttpHeaders;
  /** Sent as JSON; a stream or a Buffer as it is, with a `content-type` in `headers`. */
  body?: unknown;
}
interface Way {
  method: 'GET' | 'POST' | 'DELETE';
  /** `:name` stands for one part. */
  path: string;
  /** The most bytes of JSON, when a message is not enough. */
  takes?: number | 'stream';
  /** A browser fetches it by itself, for a picture or a download: then a ticket in the address opens it (`auth/gate.ts`). */
  ticket?: true;
  /** What goes in or out here is a way in or worth money to whoever reads it: not taken where others listen. */
  secret?: true;
  /** What the page that asks for a code needs: somebody who is not signed in has nothing else over the address that is open to the internet. */
  far?: true;
}
/** `computer`: also someone who can read the owner's files, who has no device. `key`: programs outside; all of these and nothing else lies under `/api/v1/`. */
export type Route =
  | (Way & { for: 'device'; run(asked: Asked, device: Device): Answered | Promise<Answered> })
  | (Way & { for: 'key'; run(asked: Asked): Answered | Promise<Answered> })
  | (Way & { for: 'computer' | 'anyone'; run(asked: Asked, device: Device | null): Answered | Promise<Answered> });

/** Whether the page stands on the computer itself (`Visitor.address`): a window that opens on a computer far away helps nobody. */
export const isAtComputer = (address: string): boolean => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):/.test(address);

const mostBody = 64 * 1024;
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const guards = {
  'content-security-policy': [
    "default-src 'self'",
    // The terminal and the editor put their colours into the page as style sheets.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
};

/** Answers what is asked of another machine; null when it is asked of this one. `named`: the address says which (`/api/machines/<id>/…`). */
export type PassOn = (route: Route, asked: Asked, named: string | null) => Promise<Answered | null>;

export function answerHttp(parts: { gate: Gate; devices: Devices; programs?: Pick<Keys, 'letIn'>; routes: Route[]; webFolder: string; passOn?: PassOn; /** This answer goes out although the way it takes is being closed. */ letGo?(response: ServerResponse): void }): RequestListener {
  const { gate, devices, programs, webFolder, passOn, letGo } = parts;
  const routes = parts.routes.map((route) => ({ ...route, parts: route.path.split('/') }));
  /** Answers on their way, so that a device that is taken off gets no more of them. */
  const held = new Map<string, Set<ServerResponse>>();
  devices.onGone((id) => {
    for (const response of held.get(id) ?? []) response.destroy();
  });

  function hold(id: string, response: ServerResponse): () => void {
    const answers = held.get(id) ?? new Set();
    held.set(id, answers.add(response));
    const letGo = () => {
      answers.delete(response);
      if (answers.size === 0 && held.get(id) === answers) held.delete(id);
    };
    response.on('close', letGo);
    return letGo;
  }

  async function api(request: IncomingMessage, response: ServerResponse, url: URL, visitor: Visitor, known: () => void): Promise<Answered> {
    // To which nobody comes from there, also not a page that is in.
    if (visitor.isFar && url.pathname.startsWith('/api/v1/')) throw stranger();
    // `/api/machines/<id>/agents` is `/api/agents` of that machine.
    const [, named = null, rest] = (passOn && /^\/api\/machines\/([^/]+)(\/.+)$/.exec(url.pathname)) || [];
    const found = findRoute(request.method, rest ? `/api${rest}` : url.pathname);
    // Two doors: no device opens the one of the programs, and no key any other.
    const key = programs && url.pathname.startsWith('/api/v1/') ? programs.letIn(request.headers.authorization) : null;
    const device = key ? null : gate.deviceOf(request) ?? (found?.route.ticket ? gate.byTicket(request) : null);
    if (device) known();
    else if (visitor.isFar && (named || !found?.route.far)) throw stranger();
    const maySee = key || device || found?.route.for === 'anyone' || (found?.route.for === 'computer' && gate.isComputer(request));
    // Before "there is no such thing": a stranger learns nothing about what there is.
    if (!maySee) throw new Refusal(401, 'signed-out', 'This device is not signed in.');
    if (!found) throw new Refusal(404, 'not-found', 'There is nothing at this address.');
    if (found.route.secret && visitor.isOverheard) throw notOverheard();
    const release = device ? hold(device.id, response) : () => {};
    const outlive = () => (release(), letGo?.(response));
    const { takes = mostBody } = found.route;
    const body = takes === 'stream' ? undefined : await readBody(request, takes);
    const { headers } = request;
    const gone = new AbortController();
    response.on('close', () => gone.abort());
    const asked = { ...visitor, params: found.params, query: url.searchParams, body, sent: request, headers, userAgent: headers['user-agent'], gone: gone.signal, outlive };
    // A key names projects of this computer only.
    const passed = key ? null : ((await passOn?.(found.route, asked, named)) ?? null);
    if (passed) return passed;
    // `maySee` has made sure of the device where the route asks for one.
    const answered = async () => found.route.run(key ? { ...asked, key } : asked, device as Device);
    // What such a route refuses is meant for a stranger too; what goes wrong in it is not.
    return visitor.isFar && !device ? answered().catch((error) => { if (error instanceof Refusal) return inWords(error); throw error; }) : answered();
  }

  function findRoute(method: string | undefined, pathname: string) {
    const given = pathname.split('/');
    for (const route of routes) {
      if (route.method !== method || route.parts.length !== given.length) continue;
      const params: Record<string, string> = {};
      const fits = route.parts.every((part, index) => {
        if (!part.startsWith(':')) return part === given[index];
        params[part.slice(1)] = given[index]!;
        return given[index] !== '';
      });
      if (fits) return { route, params };
    }
    return null;
  }

  async function page(request: IncomingMessage, response: ServerResponse, pathname: string, { address }: Visitor): Promise<void> {
    const isAsset = pathname.startsWith('/assets/');
    // URL has taken every ".." out, and what is still encoded stays so: the path cannot leave the folder.
    const wanted = pathname === '/' ? null : await fileFor(request, path.join(webFolder, pathname));
    if (wanted) {
      const caching = isAsset ? 'public, max-age=31536000, immutable' : 'no-store';
      return void response.writeHead(200, { 'content-type': types[path.extname(pathname)] ?? 'application/octet-stream', 'cache-control': caching, ...wanted.headers }).end(wanted.bytes);
    }
    // In the middle of an update an old page asks for a file that is gone; the page itself would be kept in its place.
    if (isAsset || pathname.endsWith('.txt')) throw new Refusal(404, 'not-found', 'There is no such file.');
    const index = await fileFor(request, path.join(webFolder, 'index.html'));
    if (!index) throw new Refusal(404, 'not-built', 'The web app is not built yet: npm run build:web');
    const cookie = gate.cookieAgain(request, address);
    response.writeHead(200, { 'content-type': types['.html'], 'cache-control': 'no-store', ...index.headers, ...(cookie && { 'set-cookie': cookie }) }).end(index.bytes);
  }

  return async (request, response) => {
    for (const [name, value] of Object.entries(guards)) response.setHeader(name, value);
    // Until it is known who asks: over the address that is open to the internet a stranger hears one thing, whatever went wrong.
    let isStranger = gate.isFar(request);
    try {
      const visitor = gate.letNear(request);
      const url = URL.parse(request.url ?? '', 'http://localhost');
      if (!url) throw new Refusal(404, 'not-found', 'This address cannot be read.');
      if (url.pathname === '/health' && request.method === 'GET' && !visitor.isFar) return answer(response, { body: { ok: true, name: 'cindertrack' } });
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await answer(response, await api(request, response, url, visitor, () => (isStranger = false)));
      if (request.method !== 'GET') throw new Refusal(404, 'not-found', 'There is nothing at this address.');
      await page(request, response, url.pathname, visitor);
    } catch (error) {
      // Whoever asked has gone, or a stream broke in the middle: then the line ends too, and nobody takes it for the whole.
      if (response.headersSent && !response.destroyed) {
        console.error(`${request.method} ${request.url?.split('?')[0]} broke off:`, error);
        response.destroy();
      }
      if (response.destroyed) return;
      const refusal = isStranger ? stranger() : error instanceof Refusal ? error : refusalFor(error) ?? new Refusal(500, 'failed', 'CinderTrack could not do this. Its own window says why.');
      if (!(error instanceof Refusal)) console.error(`${request.method} ${request.url?.split('?')[0]} failed:`, error);
      await answer(response, inWords(refusal));
    }
  };
}

const inWords = ({ status, more, code, text }: Refusal): Answered => ({ status, body: { error: { ...more, code, text } } });

const takesOf = ({ headers }: IncomingMessage): (string | undefined)[] =>
  String(headers['accept-encoding'] ?? '').split(',').map((one) => one.trim()).filter((one) => !/;\s*q=0(?:\.0*)?$/.test(one)).map((one) => one.split(';')[0]);

/** Packed as the browser can take it, when the build has laid it beside the file (`vite.config.ts`). */
async function fileFor(request: IncomingMessage, file: string): Promise<{ bytes: Buffer; headers: OutgoingHttpHeaders } | null> {
  const takes = takesOf(request);
  for (const [coding, ending] of [['br', '.br'], ['gzip', '.gz']] as const) {
    const bytes = takes.includes(coding) ? await readFile(file + ending).catch(() => null) : null;
    if (bytes) return { bytes, headers: { 'content-encoding': coding, vary: 'accept-encoding' } };
  }
  const bytes = await readFile(file).catch(() => null);
  return bytes && { bytes, headers: { vary: 'accept-encoding' } };
}

async function answer(response: ServerResponse, { status = 200, headers, body = {} }: Answered): Promise<void> {
  if (body instanceof Readable) {
    if (response.destroyed) return void body.destroy();
    response.writeHead(status, { 'cache-control': 'no-store', ...headers });
    return pipeline(body, response);
  }
  const sent = Buffer.isBuffer(body) ? body : JSON.stringify(body);
  // What the agents can do is 18 KB, asked for twice by the first page: packed it is 2.
  const isPacked = typeof sent === 'string' && sent.length > 2048 && takesOf(response.req).includes('gzip');
  const bytes = isPacked ? await promisify(gzip)(sent) : sent;
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(isPacked && { 'content-encoding': 'gzip', vary: 'accept-encoding' }), ...headers }).end(bytes);
}

/** What was sent, if it has this shape. */
export function check<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const read = schema.safeParse(value);
  if (!read.success) throw new Refusal(400, 'not-understood', faultsIn(read.error)[0]!);
  return read.data;
}

async function readBody(request: IncomingMessage, most: number): Promise<unknown> {
  const tooLong = new Refusal(413, 'too-long', 'That is too long.');
  // Said before reading: to stop in the middle ends the connection, and nobody hears why.
  if (Number(request.headers['content-length']) > most) throw tooLong;
  const pieces: Buffer[] = [];
  let bytes = 0;
  for await (const piece of piecesOf(request)) {
    bytes += piece.length;
    if (bytes > most) throw tooLong;
    pieces.push(piece);
  }
  if (bytes === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(pieces).toString('utf8'));
  } catch {
    throw new Refusal(400, 'not-understood', 'That is not JSON.');
  }
}
