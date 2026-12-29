// A whole core whose address is open to the internet, by a Tailscale of the test's own: killed between a question, its answer and the device that waits for it.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inNetwork, marked, name, outside } from '../../auth/tests/outside.ts';
import { openTwo } from './two.ts';

const tailscale = `#!/bin/sh
case "$1 $2" in
  "status --json") echo '{"Version":"1.106.7-t6e0a772fa","BackendState":"Running","Self":{"DNSName":"${name}."},"CertDomains":["${name}"]}' ;;
  "serve status") cat "$0.json" ;;
  *) printf '{"TCP":{"443":{"HTTPS":true}},"Web":{"${name}:443":{"Handlers":{"/":{"Proxy":"%s"}}}},"AllowFunnel":{"${name}:443":%s}}' "$4" "$([ "$1" = funnel ] && echo true || echo false)" > "$0.json" ;;
esac
`;

test('a question and its answer outlive a core that is killed, and no guest comes in from outside', { skip: process.platform === 'win32' }, async (t) => {
  const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-tail-')));
  writeFileSync(path.join(bin, 'tailscale'), tailscale, { mode: 0o755 });
  writeFileSync(path.join(bin, 'tailscale.json'), '{}');
  const two = await openTwo({ PATH: `${bin}:${process.env.PATH}` });
  t.after(async () => {
    await two.close();
    rmSync(bin, { recursive: true, force: true });
  });
  const { owner } = two;
  // Never the real one of this computer.
  assert.equal((await owner.get('/api/reach')).address, outside);
  assert.equal((await owner.get('/api/reach', { on: true, way: 'anywhere' })).isOpen, true);
  const killed = async () => {
    await two.stop('SIGKILL');
    await two.start();
  };
  const far = (where: string, body?: unknown, headers = {}) => two.ask(where, { method: body === undefined ? 'GET' : 'POST', body, headers: { ...marked, ...(body !== undefined && { origin: outside }), ...headers } });
  const ticket = randomBytes(32).toString('base64url');
  const pair = (more = {}) => far('/api/pair', { ticket, ...more });

  const first = await pair({ code: (await owner.get('/api/codes', {})).code });
  assert.ok(first.body.waits, first.text);
  const { open } = await owner.get('/api/knocks');
  await killed();
  assert.deepEqual(await owner.get('/api/knocks'), { open, closedUntil: null });
  assert.deepEqual((await pair()).body, first.body);
  await owner.get(`/api/knocks/${open[0].id}`, { isLetIn: true });
  await killed();
  const paired = await pair();
  assert.equal(paired.status, 200, paired.text);
  await killed();
  assert.deepEqual((await pair()).body, paired.body, 'the answer was lost with the core, and it is one device all the same');
  assert.equal((await owner.get('/api/devices')).length, 2);
  const cookie = paired.headers.get('set-cookie')!.split(';')[0]!;
  const { door } = (await far('/api/door', {}, { cookie })).body;
  const its = { cookie, 'x-cindertrack-proof': createHmac('sha256', paired.body.key).update(`door ${door}`).digest('hex') };
  assert.equal((await far('/api/devices', undefined, its)).status, 200);

  // Ten wrong codes are ten also when the core was killed among them.
  const stranger = () => far('/api/pair', { code: 'AAAA-AAAA', ticket: randomBytes(32).toString('base64url') });
  const refused = await stranger();
  const { code } = await owner.get('/api/people', { name: 'guest' });
  assert.equal((await far('/api/pair', { code, ticket: randomBytes(32).toString('base64url') })).text, refused.text, 'the code of a guest is none there');
  const guest = two.sideOf(await two.pair(code, 'guest device'));
  const { id } = (await two.people())[0]!;
  await killed();
  for (let n = 0; n < 8; n++) await stranger();
  await killed();
  assert.ok((await owner.get('/api/knocks')).closedUntil > Date.now());

  const nobody = await far('/api/nothing');
  assert.equal(nobody.status, 401);
  // No way round by the name of another computer.
  for (const where of ['/api/machines/abc/pair', '/api/machines/abc/door', '/api/machines/abc/agents']) assert.equal((await far(where, { ticket })).text, nobody.text, where);
  const as = { authorization: `Bearer ${guest.token}` };
  const asPage = { cookie: `cindertrack-${new URL(two.address).port}=${guest.token}` };
  for (const headers of [as, asPage]) for (const where of ['/api/devices', '/api/state', '/api/settings']) assert.equal((await far(where, undefined, headers)).text, nobody.text, where);
  assert.equal((await far(`/to/${id}/mcp`, {}, as)).text, nobody.text);
  assert.equal((await far('/mcp', {}, as)).text, nobody.text);
  // At the same address, but from the person's own network, a guest is in as ever.
  assert.equal((await two.ask('/api/devices', { headers: { ...inNetwork, ...as } })).status, 200);
  for (const where of ['/api/knocks', '/api/reach']) assert.equal((await guest.ask(where)).status, 404, 'that is the owner\'s');
});
