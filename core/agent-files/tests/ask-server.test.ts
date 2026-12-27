import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { signal } from '../../../adapters/processes.ts';
import { until } from '../../tests/house.ts';
import { askServer } from '../ask-server.ts';
import { openHome } from './home.ts';

const standIn = `
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
writeFileSync(process.env.PIDS, process.pid + ' ' + child.pid);
const how = process.argv[2];
if (how === 'dies') { console.error('bad key ' + process.env.KEY); process.exit(3); }
console.log('Welcome!');
const say = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (how === 'silent') return;
  if (how === 'refuses') return say({ id, error: { code: 1, message: 'no ' + process.env.KEY } });
  if (method === 'initialize') { say({ id: 1, method: 'roots/list' }); say({ id, result: { protocolVersion: params.protocolVersion, serverInfo: { name: 'stand-in', version: '1' } } }); }
  if (method === 'tools/list') say({ id, result: params.cursor ? { tools: [{ name: 'two' }] } : { tools: [{ name: 'one', description: [process.cwd(), process.env.KEY === 'k-from-outside', process.env.CINDERTRACK_X].join(' ') }], nextCursor: 'more' } });
});
`;

function program(t: TestContext) {
  const house = openHome(t, { environment: { OUTSIDE: 'k-from-outside', CINDERTRACK_X: 'ours' } });
  const file = house.write('server.mjs', standIn);
  const pids = `${house.top}/pids`;
  const server = (how: string) => ({ command: process.execPath, args: [file, how], env: { PIDS: pids, KEY: '${OUTSIDE}' } });
  const gone = async () => {
    const both = readFileSync(pids, 'utf8').split(' ').map(Number);
    assert.equal(both.length, 2);
    await until(() => both.every((pid) => !signal(pid, 0)), 'the server and what it started are gone');
  };
  return { ...house, server, gone };
}

test('a program is started, says its tools, and is gone afterwards with all it started', async (t) => {
  const { post, get, server, gone, shop } = program(t);
  await post('servers', { spot: { agent: 'pi', side: 'person', name: 'a' }, version: null, server: server('works') });
  const [line] = (await get('servers')).servers;
  assert.ok(line.line.endsWith('server.mjs works'));
  const heard = await post('servers/ask', { project: 'shop', spot: { agent: 'pi', side: 'person', name: 'a' }, version: line.version });
  assert.deepEqual(heard, { ok: true, who: 'stand-in 1', tools: [{ name: 'one', about: `${shop} true`, tokens: heard.tools[0]!.tokens }, { name: 'two', about: '', tokens: 4 }], tokens: heard.tokens, text: null, needsSignIn: false });
  assert.ok(heard.tools[0]!.tokens > 4);
  assert.equal(heard.tokens, heard.tools[0]!.tokens + 4);
  await gone();
});

test('one that fails says why without its secret, and one that is silent is ended in time', async (t) => {
  const { world, server, gone, home } = program(t);
  const ask = (how: string, time?: number) => askServer(server(how), { folder: home, environment: world.environment, time });
  const died = await ask('dies');
  assert.deepEqual([died.ok, died.text], [false, 'It ended with 3 before it answered. It said: bad key ••••••']);
  await gone();
  assert.equal((await ask('refuses')).text, 'It answered with an error: no ••••••');
  const silent = await ask('silent', 1_000);
  assert.equal(silent.text, 'It did not answer within 1 seconds.');
  await gone();
  assert.match((await askServer({ command: 'no-such-program' }, { folder: home, environment: {} })).text!, /"no-such-program" is not there/);
  assert.match((await askServer({ address: 'http://x', stream: 'sse' }, { folder: home, environment: {} })).text!, /cannot be asked/);
  assert.ok(existsSync(home));
});

test('an address is asked over HTTP, with its headers and its session', async (t) => {
  const seen: string[] = [];
  const http = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    let text = '';
    for await (const piece of request) text += piece;
    const { id, method } = text ? JSON.parse(text) : { id: null, method: 'end' };
    seen.push(`${request.method} ${method} ${request.headers['mcp-session-id'] ?? '-'} ${request.headers['mcp-protocol-version'] ?? '-'} ${request.headers.authorization}`);
    if (request.url === '/closed') return void response.writeHead(401).end();
    if (request.url === '/away') return void response.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
    if (request.url === '/page') return void response.writeHead(200).end('<html>');
    if (method === 'initialize') return void response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }).end(JSON.stringify({ id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'web' } } }));
    if (method !== 'tools/list') return void response.writeHead(202).end();
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"method":"notifications/message"}\n\ndata: {"id":');
    // It stays open: the answer is enough.
    response.write(`${id},\ndata: "result":{"tools":[{"name":"t"}]}}\n\n`);
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => (http.closeAllConnections(), http.close()));
  const at = (path: string) => askServer({ address: `http://127.0.0.1:${(http.address() as AddressInfo).port}${path}`, headers: { Authorization: 'Bearer ${T}' } }, { folder: '/', environment: { T: 'tok' } });
  assert.deepEqual(await at('/mcp'), { ok: true, who: 'web', tools: [{ name: 't', about: '', tokens: 4 }], tokens: 4, text: null, needsSignIn: false });
  assert.deepEqual(seen, ['POST initialize - - Bearer tok', 'POST notifications/initialized s1 2025-06-18 Bearer tok', 'POST tools/list s1 2025-06-18 Bearer tok', 'DELETE end s1 - Bearer tok']);
  assert.equal((await at('/closed')).needsSignIn, true);
  assert.match((await at('/away')).text!, /another address/);
  assert.match((await at('/page')).text!, /none of a tool server/);
});

test('of a long trace that line is told that names the error', async (t) => {
  const { world, home } = program(t);
  const code = `console.error('node:internal/modules/loader:1\\n  throw err;\\n  ^\\n\\nError: Cannot find module \\'/srv/missing.js\\'\\n' + '    at Function.load (node:internal/modules/cjs/loader:1:1)\\n'.repeat(12)); process.exit(1)`;
  const { text } = await askServer({ command: process.execPath, args: ['-e', code] }, { folder: home, environment: world.environment });
  assert.match(text!, /^It ended with 1 before it answered\. It said: Error: Cannot find module '\/srv\/missing\.js'/);
});
