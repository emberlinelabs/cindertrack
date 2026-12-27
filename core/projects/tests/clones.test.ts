import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { Clone } from '../../../protocol/services.ts';
import { openHouse, until, type House } from '../../tests/house.ts';
import { addressOf, createClones } from '../clones.ts';
import { groundsOfOwner } from '../../files/grounds.ts';

const password = 'geheim-9f3c';
let house: House;
let token: string;
let http: Server;
let address: string;
/** Who asks waits here until the test lets them go on. */
let gate: Promise<void> = Promise.resolve();
let asked = 0;

/** A server for Git that asks for a password. Git brings the working half with it. */
function serve(folder: string): Server {
  return createServer(async (request, response) => {
    const { authorization } = request.headers;
    if (authorization !== `Basic ${Buffer.from(`alex:${password}`).toString('base64')}`) return void response.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end();
    asked++;
    await gate;
    const [where, query = ''] = request.url!.split('?');
    const backend = spawn('git', ['http-backend'], {
      env: { ...process.env, GIT_PROJECT_ROOT: folder, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: where, QUERY_STRING: query, REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers['content-type'] ?? '', REMOTE_USER: 'alex' },
    });
    backend.stdin.on('error', () => {});
    request.pipe(backend.stdin);
    const pieces: Buffer[] = [];
    for await (const piece of backend.stdout) pieces.push(piece);
    const whole = Buffer.concat(pieces);
    const end = whole.indexOf('\r\n\r\n');
    const type = /content-type: (.*)/i.exec(whole.subarray(0, end).toString())?.[1] ?? 'text/plain';
    response.writeHead(200, { 'content-type': type.trim() }).end(whole.subarray(end + 4));
  });
}

before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
  const source = path.join(house.folder, 'served', 'shop.git');
  mkdirSync(source, { recursive: true });
  writeFileSync(path.join(source, 'a.txt'), 'one\n');
  for (const words of [['init', '-qb', 'main'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'first']]) execFileSync('git', ['-C', source, ...words]);
  mkdirSync(path.join(house.folder, 'into'));
  http = serve(path.join(house.folder, 'served')).listen(0, '127.0.0.1');
  await once(http, 'listening');
  address = `127.0.0.1:${(http.address() as AddressInfo).port}/shop.git`;
});
after(() => {
  http.closeAllConnections();
  http.close();
  house.close();
});

const into = (name: string) => path.join(house.folder, 'into', name);
const begin = async (from: string, name: string | null = null) =>
  house.ask('/api/projects', { method: 'POST', token, body: { kind: 'clone', address: from, parent: path.join(house.folder, 'into'), name } });
const clones = async (): Promise<Clone[]> => (await house.ask('/api/projects', { token })).body.clones;
async function over(id: string): Promise<Clone | undefined> {
  for (;;) {
    const one = (await clones()).find((clone) => clone.id === id);
    if (one?.state !== 'running' && one?.state !== 'cancelled') return one;
  }
}

test('a clone becomes a project, and its password is seen nowhere', async () => {
  const hold = Promise.withResolvers<void>();
  gate = hold.promise;
  asked = 0;
  const { body } = await begin(`http://alex:${password}@${address}`);
  assert.deepEqual([body.clone.state, body.clone.address], ['running', `http://${address}`]);
  await until(() => asked > 0);
  const processes = execFileSync('ps', ['-axww', '-o', 'command'], { maxBuffer: 64 * 1024 * 1024 }).toString();
  assert.ok(processes.includes(address), 'it runs right now');
  assert.ok(!processes.includes(password));
  hold.resolve();
  const done = await over(body.clone.id);
  assert.deepEqual([done?.state, done?.share], ['done', 1], done?.text);
  const project = house.store.projects.list().find(({ id }) => id === done!.projectId)!;
  assert.deepEqual([project.name, readFileSync(path.join(into('shop'), 'a.txt'), 'utf8')], ['shop', 'one\n']);
  assert.ok(!readFileSync(path.join(into('shop'), '.git/config'), 'utf8').includes(password));
  assert.deepEqual(globSync('clone-*', { cwd: path.join(house.folder, 'home') }), []);
  assert.ok(!JSON.stringify(await clones()).includes(password));

  assert.equal((await house.ask(`/api/clones/${body.clone.id}`, { method: 'DELETE', token })).status, 200);
  assert.deepEqual([await clones(), existsSync(into('shop'))], [[], true], 'off the list, and nothing else');
});

test('cancelled it leaves nothing, and what was there before is never touched', async () => {
  gate = new Promise(() => {});
  asked = 0;
  const { body } = await begin(`http://alex:${password}@${address}`, 'half');
  await until(() => asked > 0);
  assert.equal(existsSync(into('half')), true);
  await house.ask(`/api/clones/${body.clone.id}`, { method: 'DELETE', token });
  assert.equal(await over(body.clone.id), undefined);
  assert.equal(existsSync(into('half')), false);

  mkdirSync(into('mine'));
  assert.equal((await begin(`http://${address}`, 'mine')).body.error.code, 'exists');
  assert.equal(existsSync(into('mine')), true);
});

test('one that fails says why, and its folder goes', async () => {
  gate = Promise.resolve();
  const { body } = await begin(`http://alex:wrong@${address}`, 'refused');
  const failed = await over(body.clone.id);
  assert.equal(failed?.state, 'failed');
  assert.match(failed!.text, /Authentication failed|could not read/i);
  assert.ok(!failed!.text.includes('wrong') && !existsSync(into('refused')));
  assert.equal((await house.ask('/api/clones/nobody', { method: 'DELETE', token })).status, 404);
});

test('an address that would run a command, or is none, never reaches Git', async () => {
  for (const bad of ['ext::sh -c touch% /tmp/x', '--upload-pack=x', 'shop', 'https://a b', 'https://x/\ny']) assert.equal((await begin(bad)).body.error.code, 'bad-address', bad);
  assert.deepEqual(addressOf('git@example.com:a/b.git'), { address: 'git@example.com:a/b.git', secret: null });
  assert.deepEqual(addressOf('https://key-1@example.com/a/b'), { address: 'https://example.com/a/b', secret: 'https://key-1:@example.com' });
  assert.deepEqual(addressOf('ssh://me:pw@example.com/a'), { address: 'ssh://me@example.com/a', secret: null });
});

test('the next core clears away the password that a killed one left', () => {
  const home = path.join(house.folder, 'home');
  writeFileSync(path.join(home, 'clone-abc'), password);
  createClones({ home, grounds: groundsOfOwner(home), add: async () => assert.fail(), news: () => {} });
  assert.deepEqual(globSync('clone-*', { cwd: home }), []);
});
