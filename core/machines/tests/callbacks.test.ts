// A sign-in over there that waits for a browser on a port of its own computer, and the small door for it here.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { until } from '../../tests/house.ts';
import { createSignIns, openCallback, waitsAt } from '../callbacks.ts';

test('where it waits is read out of the address an agent prints, and an agent that waits nowhere has none', () => {
  // As Codex, GitHub Copilot, Pi and OpenCode print it, without the part that is theirs alone.
  const printed: [string, string | null][] = [
    ['navigate to this URL to authenticate:\r\n\r\nhttps://auth.openai.com/oauth/authorize?response_type=code&client_id=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&scope=openid\r\n', 'http://127.0.0.1:1455/'],
    ['\u001b[2mhttps://github.com/login/oauth/authorize?client_id=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A46607%2Fcallback&state=y\u001b[0m', 'http://127.0.0.1:46607/'],
    ['  https://claude.ai/oauth/authorize?code=true&redirect_uri=http%3A%2F%2Flocalhost%3A53692%2Fcallback', 'http://localhost:53692/'],
    ['https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=http://localhost:39357/oauth2callback&response_type=code', 'http://localhost:39357/'],
    // The last one counts: somebody has begun anew.
    ['redirect_uri=http%3A%2F%2Flocalhost%3A1111%2Fa then redirect_uri=http%3A%2F%2Flocalhost%3A2222%2Fa', 'http://localhost:2222/'],
    ['redirect_uri=http%3A%2F%2F%5B%3A%3A1%5D%3A3333%2Fa', 'http://[::1]:3333/'],
    ['https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode', null],
    ['https://auth.openai.com/codex/device', null],
    ['redirect_uri=http%3A%2F%2Flocalhost%2Fcallback', null],
    ['redirect_uri=http%3A%2F%2Flocalhost.evil.example%3A1455%2F', null],
    ['redirect_uri=http%3A%2F%2Flocalhost%3A22%2F', null],
    ['redirect_uri=http%3A%2F%2Flocalhost%3A70000%2F', null],
    ['Starting local login server on http://localhost:1455.', null],
  ];
  for (const [text, address] of printed) assert.equal(waitsAt(text)?.href ?? null, address, text);
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
/** The agent over there, behind the tunnel to it. */
async function waiting(t: TestContext, answer: RequestListener, wanted?: number) {
  const folder = mkdtempSync('/tmp/ct-back-');
  const socketPath = path.join(folder, 's');
  const asked: { url: string; headers: IncomingHttpHeaders }[] = [];
  const agent = createServer((request, response) => (asked.push({ url: request.url!, headers: request.headers }), answer(request, response))).listen(socketPath);
  await once(agent, 'listening');
  const port = wanted ?? (await freePort());
  let ended = 0;
  const callback = await openCallback(new URL(`http://localhost:${port}/`), async () => ({ socketPath, end: async () => void ended++ }));
  t.after(() => {
    callback.close();
    agent.closeAllConnections();
    agent.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const visit = (where: string, { method = 'GET', host = `localhost:${port}`, ...headers }: Record<string, string> = {}) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: where, method, headers: { host, ...headers } }, async (response) => {
      let body = '';
      for await (const piece of response) body += piece;
      resolve({ status: response.statusCode!, headers: response.headers, body });
    }).on('error', reject).end();
  });
  return { port, callback, asked, visit, ended: () => ended };
}

test('the browser comes back through it as it would over there, with no cookie and no script on either side', async (t) => {
  const { asked, visit, port } = await waiting(t, (_, response) => void response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'cindertrack-3010=theirs', 'clear-site-data': '"*"', 'content-security-policy': 'none' }).end('<script>steal()</script>Signed in'));
  const back = await visit('/auth/callback?code=abc&state=x%2Fy', { cookie: 'cindertrack-3010=ours', origin: 'http://localhost:3010' });
  assert.deepEqual([back.status, back.body], [200, '<script>steal()</script>Signed in']);
  assert.equal(asked[0]!.url, '/auth/callback?code=abc&state=x%2Fy');
  assert.equal(asked[0]!.headers.host, `localhost:${port}`);
  assert.deepEqual([asked[0]!.headers.cookie, asked[0]!.headers.origin], [undefined, undefined], 'cookies of localhost go to every port, so ours would reach that computer');
  assert.deepEqual([back.headers['set-cookie'], back.headers['clear-site-data']], [undefined, undefined]);
  assert.match(back.headers['content-security-policy'] as string, /^sandbox; default-src 'none'/);
});

test('it leads on where the agent wants it to, but to nothing else of this computer', async (t) => {
  let to = '';
  const { visit, port } = await waiting(t, (_, response) => void response.writeHead(302, { location: to }).end());
  for (const [where, leads] of [['/success', true], [`http://localhost:${port}/success`, true], ['https://claude.ai/oauth/code/success', true], ['http://127.0.0.1:3010/', false], ['//127.0.0.1:3010/', false], ['javascript:alert(1)', false], ['http://router.local/', false]] as const) {
    to = where;
    assert.equal((await visit('/')).headers.location, leads ? where : undefined, where);
  }
});

test('nobody else gets in by it: no other act, no other name, no address of elsewhere', async (t) => {
  const { visit, asked, port } = await waiting(t, (_, response) => void response.end('hello'));
  assert.equal((await visit('/', { method: 'POST' })).status, 403);
  assert.equal((await visit('/', { host: `evil.example:${port}` })).status, 403);
  assert.equal((await visit('http://elsewhere.example/')).status, 403);
  assert.deepEqual(asked, []);
  assert.equal((await visit('/', { host: `127.0.0.1:${port}` })).status, 200);
});

test('it is gone with the sign-in, and so is the tunnel', async (t) => {
  const { visit, callback, ended } = await waiting(t, (_, response) => void response.end('hello'));
  assert.equal(callback.isOpen, true);
  callback.close();
  await assert.rejects(visit('/'), /ECONNREFUSED/);
  assert.equal(ended(), 1);
});

test('where the port is taken here, or the browser is on another device, the address it ended at does the same', async (t) => {
  const other = createServer().listen(0, '127.0.0.1');
  await once(other, 'listening');
  t.after(() => other.close());
  const { port } = other.address() as AddressInfo;
  let status = 200;
  const { callback, asked } = await waiting(t, (_, response) => void response.writeHead(status).end(), port);
  assert.equal(callback.isOpen, false);
  await callback.visit(` http://localhost:${port}/auth/callback?code=abc#x `);
  assert.deepEqual(asked.map(({ url }) => url), ['/auth/callback?code=abc']);
  for (const wrong of ['', 'abc', `http://localhost:${port + 1}/auth/callback?code=abc`, `https://evil.example:${port}/auth/callback`, `http://evil.example:${port}/`]) {
    await assert.rejects(callback.visit(wrong), ({ status, code }) => status === 400 && code === 'other-address', wrong);
  }
  assert.equal(asked.length, 1);
  status = 400;
  await assert.rejects(callback.visit(`http://localhost:${port}/auth/callback?state=old`), ({ code }) => code === 'not-taken');
  await until(() => asked.length === 2);
});

const prints = (port: number) => Buffer.from(`Open https://x.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A${port}%2Fcallback\r\n`);

test('it listens to the terminal of the sign-in alone, and what it opened goes with that terminal', async (t) => {
  const [first, second] = [await freePort(), await freePort()];
  const open: number[] = [];
  const left: string[] = [];
  let told = 0;
  const signIns = createSignIns(async (port) => (open.push(port), { socketPath: '/nowhere', end: async () => void open.splice(open.indexOf(port), 1) }), () => void told++, (shellId) => void left.push(shellId));
  t.after(signIns.close);
  assert.equal(signIns.window('shell'), null);
  await assert.rejects(async () => signIns.visit(`http://localhost:${first}/`), ({ code }) => code === 'no-sign-in');
  signIns.begin('shell');
  assert.equal(signIns.window('other'), null);
  const hears = signIns.window('shell')!;
  hears(prints(first).subarray(0, 60));
  hears(prints(first).subarray(60));
  await until(() => signIns.now() !== null);
  assert.deepEqual(signIns.now(), { address: `http://localhost:${first}/`, isOpen: true });
  // The person began anew in the same terminal, and the agent waits on another port.
  hears(prints(second));
  await until(() => signIns.now()?.address === `http://localhost:${second}/`);
  assert.deepEqual(open, [second]);
  signIns.over('other');
  assert.notEqual(signIns.now(), null);
  signIns.over('shell');
  assert.deepEqual([signIns.now(), open, told], [null, [], 4]);
  hears(prints(first));
  assert.deepEqual(open, [], 'a window that is left open opens nothing');
  signIns.begin('next');
  assert.deepEqual(left, []);
  signIns.begin('last');
  assert.deepEqual(left, ['next'], 'its page went away without a word');
});

test('a line that breaks in the middle takes the port along, and the next window on that terminal brings it back', async (t) => {
  const port = await freePort();
  let tunnels = 0;
  const signIns = createSignIns(async () => (tunnels++, { socketPath: '/nowhere', async end() {} }), () => {}, () => {});
  t.after(signIns.close);
  signIns.begin('shell');
  signIns.window('shell')!(prints(port));
  await until(() => signIns.now() !== null);
  signIns.drop();
  assert.equal(signIns.now(), null);
  // It goes on behind what it has read, so the address is not said again.
  assert.ok(signIns.window('shell'));
  await until(() => signIns.now() !== null);
  assert.deepEqual([signIns.now(), tunnels], [{ address: `http://localhost:${port}/`, isOpen: true }, 2]);
});
