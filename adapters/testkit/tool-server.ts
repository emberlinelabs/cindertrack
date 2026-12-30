import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** Our tools as an agent is given them, for tests: `seen` has what was called. */
export async function toolServer(...names: string[]) {
  const seen: { name: string; input: unknown }[] = [];
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const piece of request) body += piece;
    if (request.method !== 'POST') return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    if (method === 'tools/call') seen.push({ name: params.name, input: params.arguments });
    const tools = names.map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }));
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cindertrack', version: '1' } }
      : method === 'tools/list' ? { tools } : { content: [{ type: 'text', text: 'done over there' }] };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    seen,
    tools: { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token: 'secret', names },
    close(): void {
      server.closeAllConnections();
      server.close();
    },
  };
}
