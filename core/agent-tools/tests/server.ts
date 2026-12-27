import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { Way } from '../../../protocol/goals.ts';
import { mcpOver } from '../../../runner/mcp.ts';
import { deskWorld } from './help.ts';

/** The tools behind a real address on loopback, as a runner offers them. */
export async function served(t: TestContext, { way = {}, beat }: { way?: Partial<Way>; beat?: number } = {}) {
  const all = deskWorld(t, way);
  const doors = new Map<string, NonNullable<ReturnType<Parameters<typeof mcpOver>[0]['enter']>>>();
  /** What the runner of this chat does; the token it gives its agent. */
  function offer(chatId: string): string {
    const token = `of-${chatId}`;
    const call = async (name: string, input: unknown, gone: AbortSignal) => {
      const { picture, ...said } = (await all.desk.call(chatId, name, input, gone))!;
      return { ...said, ...(picture && { picture: { mime: picture.mime, data: picture.data.toString('base64') } }) };
    };
    doors.set(token, { offers: all.desk.tools(chatId), call });
    return token;
  }
  const token = offer('maker');
  const handle = mcpOver({ enter: (given) => doors.get(given) ?? null, beat });
  const http = createServer((request, response) => {
    Object.defineProperty(request.socket, 'remoteAddress', { value: request.headers['x-from'] ?? '127.0.0.1', configurable: true });
    if (request.headers['x-host']) request.headers.host = String(request.headers['x-host']);
    void handle(request, response);
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    http.close(resolve);
    http.closeAllConnections();
  }));
  const address = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

  const post = (body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) =>
    fetch(address, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal,
    });
  let id = 0;
  const ask = (method: string, params: unknown = {}, headers?: Record<string, string>, signal?: AbortSignal) =>
    post({ jsonrpc: '2.0', id: ++id, method, params }, headers, signal);
  return { ...all, offer, token, address, post, ask };
}
