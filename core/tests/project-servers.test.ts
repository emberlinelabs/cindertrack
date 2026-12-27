import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { ProjectServersSchema } from '../../protocol/more-settings.ts';
import { openHome } from '../agent-files/tests/home.ts';
import { agentFileRoutes } from '../agent-files/routes.ts';
import type { World } from '../agent-files/places.ts';
import { projectServers, serversOff } from '../project-servers.ts';
import { openStore } from '../store/open.ts';

/** A tool server with one tool, which asks its environment how long the words about it are. */
const program = `let rest='';process.stdin.on('data',(data)=>{rest+=data;const lines=rest.split('\\n');rest=lines.pop();for(const line of lines){const {id,method}=JSON.parse(line);if(id===undefined)continue;
const result=method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{},serverInfo:{name:'z',version:'1'}}:{tools:[{name:'look',description:'x'.repeat(Number(process.env.LONG??0)),inputSchema:{type:'object'}}]};
console.log(JSON.stringify({jsonrpc:'2.0',id,result}))}})`;

function world(t: TestContext) {
  const home = openHome(t);
  const store = openStore('');
  t.after(() => store.close());
  store.projects.add({ id: 'shop', name: 'Shop', path: home.shop, missing: false });
  const world: World = { ...home.world, environmentOf: () => ({ ...home.world.environment, LONG: '4000' }), heard: (...what) => servers.heard(...what) };
  const servers = projectServers({ store, world, now: () => 7, news: () => {} });
  const ask = agentFileRoutes({ world }).find(({ path }) => path === '/api/agent-files/servers/ask')!;
  const [list, press] = servers.routes;
  const read = async (answer: unknown) => ProjectServersSchema.parse((await answer as { body: unknown }).body).agents;
  return {
    ...home, store,
    get: (query: Record<string, string> = { project: 'shop' }) => read(list!.run({ query: new URLSearchParams(query) } as never, {} as never)),
    turn: (agent: string, name: string, on: boolean) => read(press!.run({ body: { project: 'shop', agent, name, on } } as never, {} as never)),
    ask: async (spot: object, version: string) => (await ask.run({ body: { project: 'shop', spot, version } } as never, {} as never)).body as { ok: boolean; text: string | null },
  };
}

test('a server is off for the chats of one project, and no file of the person changes', async (t) => {
  const { write, read, get, turn, store } = world(t);
  const own = JSON.stringify({ mcpServers: { zebra: { command: 'zebra', env: { KEY: 'very-secret-1' } }, lion: { command: 'lion' } } });
  write('home/.claude.json', own);
  write('home/.pi/agent/mcp.json', JSON.stringify({ mcpServers: { zebra: { command: 'zebra' } } }));
  const all = await get();
  assert.deepEqual(all.map(({ id, can, servers }) => [id, can, servers.map(({ name, on }) => [name, on])]), [['claude', true, [['zebra', true], ['lion', true]]], ['pi', false, [['zebra', true]]]]);
  assert.doesNotMatch(JSON.stringify(all), /very-secret/);

  const after = await turn('claude', 'zebra', false);
  assert.deepEqual(after[0]!.servers.map(({ name, on, offThere }) => [name, on, offThere]), [['zebra', false, false], ['lion', true, false]]);
  assert.deepEqual([serversOff(store.settings, 'shop', 'claude'), serversOff(store.settings, 'shop', 'pi'), serversOff(store.settings, 'other', 'claude')], [['zebra'], [], []]);
  assert.equal(read('home/.claude.json'), own);
  assert.equal((await get({}))[0]!.servers[0]!.on, true, 'for all projects nothing is left out');
  await turn('claude', 'zebra', true);
  assert.equal(store.settings.get('shop', 'servers-off'), null);
});

test('what a server costs is kept once it was asked, until it is another one', async (t) => {
  const { write, get, ask } = world(t);
  const put = (more: object = {}) => write('home/.claude.json', JSON.stringify({ mcpServers: { zebra: { command: process.execPath, args: ['-e', program], ...more } } }));
  put();
  const [line] = (await get())[0]!.servers;
  assert.equal(line!.cost, null);
  const heard = await ask({ agent: 'claude', side: 'person', name: 'zebra' }, line!.version);
  assert.ok(heard.ok, heard.text ?? '');
  const { cost } = (await get())[0]!.servers[0]!;
  assert.deepEqual([cost!.tools, cost!.at], [1, 7]);
  assert.ok(Math.abs(cost!.tokens - 1010) < 5, `${cost!.tokens}: with the environment of the project`);
  put({ env: { LONG: '8000' } });
  assert.equal((await get())[0]!.servers[0]!.cost, null);
});
