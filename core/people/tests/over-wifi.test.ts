// A whole core, opened for the network this computer is in: over that way come the owner's own pages alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { pageOver } from '../../auth/tests/over-wifi.ts';
import { openTwo } from './two.ts';

test('over Wi-Fi no guest, no program and no agent gets in, and nothing that is a way in goes out', { skip: process.platform === 'win32' }, async (t) => {
  const two = await openTwo();
  t.after(() => two.close());
  const { routes } = JSON.parse(readFileSync(two.routesFile, 'utf8')) as { routes: { method: string; path: string; for: string; secret?: true }[] };
  // Whoever asks these two shows nothing and is told nothing. Any other door without a sign-in stays shut here.
  assert.deepEqual(routes.filter((route) => route.for === 'anyone' && !route.secret).map(({ path }) => path).sort(), ['/api/door', '/api/pair']);
  const secrets = routes.filter(({ secret }) => secret).map(({ method, path }) => `${method} ${path}`);
  for (const one of ['POST /api/codes', 'POST /api/keys', 'POST /api/keys/:id', 'GET /api/rounds/:id/key', 'POST /api/rounds/:id/key', 'POST /api/rounds/:id/call', 'POST /api/webhooks', 'POST /api/credits/key', 'POST /api/settings/environment']) assert.ok(secrets.includes(one), one);

  const { state, address } = await two.owner.get('/api/wifi', { on: true });
  if (state !== 'on') return t.skip(`this computer is in no network whose router it knows: ${state}`);
  const phone = await pageOver((await two.owner.get('/api/codes', { way: 'wifi' })).link).signIn();
  assert.equal((await phone.go('GET', '/api/settings')).status, 200);
  for (const one of [...secrets, 'POST /api/people']) {
    const [method, where] = one.split(' ') as [string, string];
    const answer = await phone.go(method, where.replace(':id', 'abc'), method === 'POST' ? { name: 'Eve' } : undefined);
    assert.deepEqual([answer.status, (await answer.json()).error.code], [403, 'not-over-wifi'], one);
  }

  // With the name of the computer itself, as nobody's browser would: then a guest's own core would take them.
  const guest = await two.invite('guest');
  const { hostname, port } = new URL(address);
  const asks = (path: string, headers: Record<string, string>, method = 'GET') => new Promise<number>((resolve, reject) => {
    request({ host: hostname, port, path, method, headers: { host: `localhost:${port}`, ...headers } }, (answer) => resolve(answer.resume().statusCode!)).on('error', reject).end();
  });
  const bearer = { authorization: `Bearer ${guest.token}` };
  assert.equal(await asks('/api/devices', bearer), 403);
  assert.equal(await asks('/api/devices', { ...bearer, host: `${hostname}:${port}` }), 403);
  assert.equal(await asks('/api/devices', { cookie: `cindertrack-${port}=${guest.token}` }), 403);
  assert.equal(await asks(`/to/${guest.id}/mcp`, bearer, 'POST'), 403);
  assert.equal(await asks('/mcp', bearer, 'POST'), 403);
  assert.equal(await asks('/api/pair', { host: `${hostname}:${port}`, 'content-type': 'application/json' }, 'POST'), 400);

  /** What a line says to somebody who brings a token along in its first word. */
  const line = (where: string, first: object, headers: Record<string, string> = {}) => new Promise<string>((resolve) => {
    const socket = new WebSocket(`${address.replace('http', 'ws')}${where}`, { headers });
    socket.on('open', () => socket.send(JSON.stringify(first)));
    socket.on('message', (data) => { const { type, error } = JSON.parse(String(data)); if (type !== 'bye') resolve(`in: ${type}`); else resolve(error.code); socket.close(); });
    socket.on('close', (code) => resolve(String(code)));
    socket.on('error', (error) => resolve(error.message));
  });
  for (const { token } of [two.owner, guest]) {
    assert.equal(await line('/live', { type: 'hello', token, visible: true }), 'signed-out');
    assert.equal(await line('/shells', { type: 'join', after: null, led: false, token }), 'signed-out');
    assert.match(await line('/live', { type: 'hello', token, visible: true }, { host: `localhost:${port}`, authorization: `Bearer ${token}` }), /403/);
  }
});
