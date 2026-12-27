import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Offer, ToolAnswer } from '../protocol/commands.ts';
import { isToken } from './socket.ts';

/**
 * The part of the Model Context Protocol that tools need, over its "Streamable HTTP", written from the public specification. The runner speaks
 * it, not the core: an agent looks for its tools only once, when it starts, and there may be no core in that moment.
 */

/** From this version on there is no handshake: each request says its version, and headers repeat what it is about. */
const modern = '2026-07-28';
/** With a handshake, the newest first. */
const older = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const supported = [modern, ...older];

const maxBody = 1024 * 1024;
const loopback = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;
const ownHost = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const ns = 'io.modelcontextprotocol';
const server = { name: 'cindertrack', version: '2' };
const capabilities = { tools: {} };

type Fields = Record<string, unknown>;
type Id = string | number | null;
interface Reply {
  status: number;
  message: Fields;
}

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const fault = (status: number, id: Id, code: number, message: string, data?: Fields): Reply => ({
  status,
  message: { jsonrpc: '2.0', id, error: { code, message, ...(data && { data }) } },
});

interface Tools {
  offers: readonly Offer[];
  call(name: string, input: unknown, gone: AbortSignal): Promise<ToolAnswer>;
}

export interface McpPorts {
  /** What whoever comes with this token may use; null: he is not let in. */
  enter(token: string): Tools | null;
  /** Milliseconds after which a call that still runs gives a sign of life, and again each time: clients give up on a silent one. */
  beat?: number;
}

/** Opens the door for the agent of this runner, for as long as the runner lives. The token never leaves this computer, and is of use only here. */
export async function openDoor(tools: Tools): Promise<{ address: string; token: string }> {
  const token = randomBytes(32).toString('base64url');
  const http = createServer(mcpOver({ enter: (given) => (isToken(given, token) ? tools : null) })).listen(0, '127.0.0.1');
  await once(http, 'listening');
  return { address: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, token };
}

/** The names under which the command `cindertrack` in the agent's shell looks for the door. */
export const inShell = ({ address, token }: { address: string; token: string }) => ({ CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token });

/** Answers whatever is sent to it. It never throws. */
export function mcpOver({ enter, beat = 15_000 }: McpPorts) {
  /** Null: nothing is to be answered. */
  async function reply({ offers, call }: Tools, headers: IncomingMessage['headers'], message: unknown, gone: AbortSignal): Promise<Reply | null> {
    if (!isFields(message) || message.jsonrpc !== '2.0') return fault(400, null, -32600, 'This is no JSON-RPC 2.0 message.');
    const { id, method } = message;
    if (typeof method !== 'string') return 'result' in message || 'error' in message ? null : fault(400, null, -32600, 'The method is missing.');
    if (id === undefined) return null;
    if (typeof id !== 'string' && typeof id !== 'number') return fault(400, null, -32600, 'The id has to be a string or a number.');

    const params = isFields(message.params) ? message.params : {};
    const wrong = faultOfVersion(id, method, params, headers);
    if (wrong) return wrong;
    const isModern = headers['mcp-protocol-version'] === modern;
    const good = (result: Fields, isKept = false): Reply => ({
      status: 200,
      message: {
        jsonrpc: '2.0',
        id,
        // The tools of a chat stay the same for as long as it lives.
        result: isModern ? { ...result, resultType: 'complete', _meta: { [`${ns}/serverInfo`]: server }, ...(isKept && { ttlMs: 3_600_000, cacheScope: 'private' }) } : result,
      },
    });

    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion as string;
        return good({ protocolVersion: older.includes(asked) ? asked : older[0], capabilities, serverInfo: server });
      }
      case 'server/discover':
        return good({ supportedVersions: supported, capabilities }, true);
      case 'ping':
        return good({});
      case 'tools/list':
        return good({ tools: offers }, true);
      case 'tools/call': {
        const one = offers.find(({ name }) => name === params.name);
        if (!one) return fault(isModern ? 400 : 200, id, -32602, `There is no tool "${params.name}". There are: ${offers.map(({ name }) => name).join(', ')}.`);
        const { ok, text, picture } = await call(one.name, params.arguments ?? {}, gone);
        const content = [{ type: 'text', text }, ...(picture ? [{ type: 'image', data: picture.data, mimeType: picture.mime }] : [])];
        return good({ content, isError: !ok });
      }
      default:
        // Older clients take a 404 for a session that has ended.
        return fault(isModern ? 404 : 200, id, -32601, `There is no method "${method}".`);
    }
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = ({ status, message }: Reply, headers: Record<string, string> = {}) =>
      void response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(message));

    // Over a socket of this computer there is no address: so the owner's door hands on what the agents of an invited person ask.
    // No agent is a web page, which would come with its origin. The address for the phone is passed on from this computer, but keeps its name.
    const { origin, host = '' } = request.headers;
    if (origin !== undefined || !ownHost.test(host) || !loopback.test(request.socket.remoteAddress ?? '::1'))
      return send(fault(403, null, -32600, 'Only agents on this computer may call this.'));
    if (request.method !== 'POST') return send(fault(405, null, -32600, 'Only POST is answered here.'), { allow: 'POST' });
    const [, given = ''] = request.headers.authorization?.match(/^Bearer +(\S+)$/i) ?? [];
    const tools = enter(given);
    if (!tools) return send(fault(401, null, -32600, 'This token is not valid, or no longer.'), { 'www-authenticate': 'Bearer' });

    const body = await bodyOf(request);
    if (body === null) return send(fault(413, null, -32600, 'This call is too large: 1 MB at most.'));
    let message: unknown;
    try {
      message = JSON.parse(body);
    } catch {
      return send(fault(400, null, -32700, 'This is no JSON.'));
    }

    const hungUp = new AbortController();
    response.on('close', () => response.writableFinished || hungUp.abort());
    const one = (its: unknown) => reply(tools, request.headers, its, hungUp.signal);
    const alive = request.headers.accept?.includes('text/event-stream') ? signsOfLife(response, message, beat) : null;
    try {
      if (Array.isArray(message) && message.length > 0) {
        const replies = (await Promise.all(message.map(one))).filter((its) => its !== null).map((its) => its.message);
        if (replies.length === 0) return void response.writeHead(202).end();
        return response.headersSent ? endStream(response, replies) : void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(replies));
      }
      const its = await one(message);
      if (!its) return void response.writeHead(202).end();
      return response.headersSent ? endStream(response, its.message) : send(its);
    } finally {
      clearInterval(alive ?? undefined);
    }
  }

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    try {
      await answer(request, response);
    } catch (error) {
      // Who hung up while sending is no fault of ours.
      if (request.errored) return;
      console.error('A call of an agent failed:', error);
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify(fault(500, null, -32603, 'CinderTrack could not answer this.').message));
    }
  };
}

function faultOfVersion(id: Id, method: string, params: Fields, headers: IncomingMessage['headers']): Reply | null {
  const meta = isFields(params._meta) ? params._meta : {};
  const inHeader = headers['mcp-protocol-version'];
  const inBody = meta[`${ns}/protocolVersion`];
  const unknown = [inHeader, inBody].find((one) => one !== undefined && !supported.includes(one as string));
  if (unknown !== undefined) return fault(400, id, -32022, 'Unsupported protocol version', { supported, requested: unknown });
  if (inHeader !== modern && inBody !== modern) return null;

  if (inBody === undefined || !isFields(meta[`${ns}/clientCapabilities`])) return fault(400, id, -32602, 'The version or the capabilities of the client are missing in _meta.');
  const name = method === 'tools/call' ? params.name : undefined;
  if (inHeader === inBody && headers['mcp-method'] === method && (name === undefined || headers['mcp-name'] === name)) return null;
  return fault(400, id, -32020, 'Header mismatch: MCP-Protocol-Version, Mcp-Method and Mcp-Name have to say what the body says.');
}

/** Null: too large. It is read to its end all the same, because a client that is still sending would not hear the answer. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size <= maxBody) parts.push(part);
    else parts.length = 0;
  }
  return size <= maxBody ? Buffer.concat(parts).toString() : null;
}

/** Turns the answer into a stream once a call takes long. A quick one stays a plain answer. */
function signsOfLife(response: ServerResponse, message: unknown, beat: number): NodeJS.Timeout {
  const progressToken = isFields(message) && isFields(message.params) && isFields(message.params._meta) ? message.params._meta.progressToken : undefined;
  let progress = 0;
  return setInterval(() => {
    if (response.destroyed) return;
    if (!response.headersSent) response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    if (progressToken === undefined) response.write(':\n\n');
    else writeMessage(response, { jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: ++progress } });
  }, beat);
}

const writeMessage = (response: ServerResponse, message: unknown) => response.write(`data: ${JSON.stringify(message)}\n\n`);

function endStream(response: ServerResponse, message: unknown): void {
  writeMessage(response, message);
  response.end();
}
