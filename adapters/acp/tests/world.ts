import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after } from 'node:test';

import type { Permission, StartInput } from '../../../protocol/commands.ts';
import { acpAdapter } from '../index.ts';
import { usual } from '../open.ts';
import type { Profile } from '../profile.ts';
import { newFolder } from './help.ts';
import type { ModelServer } from './model-server.ts';

const quick = { ...usual, quietMs: 300, watchMs: 50 };

/** A real OpenCode, DSH or Copilot with a home of its own, whose every way out leads to the stand-in for the model. */
export async function openWorld(profile: Profile, server: ModelServer, folder: string) {
  const home = newFolder();
  const model = { baseURL: `${server.address}/v1` };
  const environment: Record<string, string> = {
    HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'), XDG_STATE_HOME: path.join(home, 'state'), XDG_CACHE_HOME: path.join(home, 'cache'),
    DSH_HOME: path.join(home, 'dsh'), HOUSE_KEY: 'none',
    COPILOT_HOME: path.join(home, 'copilot'), COPILOT_CACHE_HOME: path.join(home, 'cache/copilot'), COPILOT_PROVIDER_BASE_URL: model.baseURL, COPILOT_MODEL: 'small', COPILOT_OFFLINE: 'true',
    HTTP_PROXY: server.address, HTTPS_PROXY: server.address, http_proxy: server.address, https_proxy: server.address, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: 'house/small', small_model: 'house/small', enabled_providers: ['house'], autoupdate: false, share: 'disabled',
      provider: { house: { npm: '@ai-sdk/openai-compatible', name: 'House', options: { ...model, apiKey: 'none' }, models: { small: { name: 'Small', limit: { context: 200_000, output: 8_000 }, variants: { low: {}, high: {} } }, big: { name: 'Big', limit: { context: 100_000, output: 8_000 } } } } },
    }),
  };
  mkdirSync(environment.DSH_HOME!);
  writeFileSync(path.join(environment.DSH_HOME!, 'cordis.patch.yml'), JSON.stringify([
    { id: 'session-telemetry-otel', disabled: true },
    { id: 'llm-pi-ai', config: { providers: { house: { api: 'openai-completions', displayName: 'House', ...model, apiKeyEnv: 'HOUSE_KEY', models: [
      { id: 'small', name: 'Small', contextWindow: 200_000, maxTokens: 8_000, input: ['text', 'image'], reasoningEfforts: { low: 'low', high: 'high' } }, { id: 'big', name: 'Big', contextWindow: 100_000, maxTokens: 8_000 },
    ] } } } },
    { id: 'acp', config: { provider: 'house', model: 'small' } },
  ]));
  const start = (permission: Permission, change: Partial<StartInput> = {}): StartInput => ({
    chatId: 'c', adapter: profile.id, folder, options: { model: null, effort: null, permission, fast: false }, resume: null, skills: [], helpers: true,
    tools: null, preface: null, moreFolders: [], environment, ...change,
  });
  return { adapter: acpAdapter(profile, quick), start, environment };
}

/** A server of ours with one tool, over HTTP as the core's is. */
export async function goalTools() {
  const server = http.createServer(async (request, response) => {
    let text = '';
    for await (const part of request.setEncoding('utf8')) text += part;
    if (request.method !== 'POST' || request.headers.authorization !== 'Bearer tok') return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(text);
    if (id === undefined) return void response.writeHead(202).end();
    const results: Record<string, unknown> = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cindertrack', version: '2' } },
      'tools/list': { tools: [{ name: 'goal_open', description: 'Opens a goal', inputSchema: { type: 'object', properties: { wish: { type: 'string' } } } }] },
      'tools/call': { content: [{ type: 'text', text: `opened ${params?.arguments?.wish}` }] },
    };
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: results[method] ?? {} }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => { server.closeAllConnections(); server.close(); });
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, token: 'tok', names: ['goal_open'] };
}
