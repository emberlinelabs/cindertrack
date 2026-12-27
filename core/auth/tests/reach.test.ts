import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReach, type Run } from '../reach.ts';

const name = 'mac.example.ts.net';
const address = `https://${name}`;

/** A Tailscale of our own: `ways` is what it serves, `answers` what its commands do. */
function setUp(given: { state?: string; certs?: string[]; ways?: object; serve?: (tail: { ways: object }) => string; missing?: string[]; own?: object; dead?: number[] } = {}) {
  const tail = { ways: given.ways ?? {}, calls: [] as string[] };
  const kept = new Map<string, unknown>(given.own ? [['reach', given.own]] : []);
  const run: Run = async (program, args) => {
    if (given.missing?.includes(program)) return null;
    const what = args.join(' ');
    if (what.startsWith('status')) return JSON.stringify({ BackendState: given.state ?? 'Running', Self: { DNSName: `${name}.` }, CertDomains: given.certs ?? [name] });
    if (what === 'serve status --json') return JSON.stringify(tail.ways);
    tail.calls.push(what);
    if (given.serve) return given.serve(tail);
    const door = Number(what.match(/--https=(\d+)/)![1]);
    const { [door]: _, ...rest } = byDoor(tail.ways);
    tail.ways = both(...Object.values(rest), ...(what.endsWith('off') ? [] : [leads('http://127.0.0.1:3010', door)]));
    return '';
  };
  const settings = { get: (key: string) => kept.get(key) ?? null, set: (key: string, value: unknown) => void kept.set(key, value) };
  return { tail, reach: createReach({ settings, port: 3010, run, isDead: async (_, port) => (given.dead ?? spare).includes(port) }) };
}
/** Where nothing of this computer listens. */
const spare = [8443, 8444, 8445, 8446, 8447];
type Served = { TCP: Record<string, object>; Web: Record<string, object> };
const leads = (target: string, door = 443): Served => ({ TCP: { [door]: { HTTPS: true } }, Web: { [`${name}:${door}`]: { Handlers: { '/': { Proxy: target } } } } });
const both = (...ways: Served[]): Served => ({ TCP: Object.assign({}, ...ways.map((way) => way.TCP)), Web: Object.assign({}, ...ways.map((way) => way.Web)) });
const byDoor = (ways: object): Record<string, Served> => {
  const { TCP = {}, Web = {} } = ways as Partial<Served>;
  return Object.fromEntries(Object.keys(TCP).map((door) => [door, { TCP: { [door]: TCP[door]! }, Web: { [`${name}:${door}`]: Web[`${name}:${door}`]! } }]));
};
const other = 'http://127.0.0.1:8080';
const ours = { address, port: 3010 };
const toEnd = 'tailscale serve --https=443 off';

test('what stands in the way is told apart, and asking changes nothing', async () => {
  const mac = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  const cases: [Parameters<typeof setUp>[0], object][] = [
    [{ missing: ['tailscale', mac] }, { state: 'not-installed' }],
    [{ state: 'NeedsLogin' }, { state: 'not-connected' }],
    [{ certs: [] }, { state: 'not-allowed', link: 'https://login.tailscale.com/admin/dns' }],
    [{}, { state: 'off', address }],
    [{ ways: leads('http://127.0.0.1:3010') }, { state: 'off', address }],
    [{ ways: leads('http://127.0.0.1:3010'), own: ours }, { state: 'on', address, toEnd }],
    [{ ways: leads('http://127.0.0.1:3010'), own: ours, missing: ['tailscale'] }, { state: 'on', address, toEnd: `TAILSCALE_BE_CLI=1 ${mac} serve --https=443 off` }],
    [{ ways: { Foreground: { s: leads('http://127.0.0.1:3010') } }, own: ours }, { state: 'on', address, toEnd: null }],
    [{ ways: leads('http://127.0.0.1:8080'), own: ours }, { state: 'off', address: `${address}:8443` }],
    [{ ways: leads('http://127.0.0.1:30100'), own: ours }, { state: 'off', address: `${address}:8443` }],
    [{ ways: leads('http://127.0.0.1:3999'), own: { address, port: 3999 } }, { state: 'off', address }],
    [{ ways: { TCP: { 443: { TCPForward: '127.0.0.1:22' } } } }, { state: 'off', address: `${address}:8443` }],
    [{ ways: both(leads(other), leads(other, 8443)) }, { state: 'off', address: `${address}:8444` }],
    [{ ways: leads(other), dead: [8444] }, { state: 'off', address: `${address}:8444` }],
    [{ ways: leads(other), dead: [] }, { state: 'taken', by: other, toEnd }],
    [{ ways: both(leads(other), leads('http://127.0.0.1:3010', 8443)), own: { address: `${address}:8443`, port: 3010 } }, { state: 'on', address: `${address}:8443`, toEnd: 'tailscale serve --https=8443 off' }],
    [{ ways: both(leads(other), leads('http://127.0.0.1:3999', 8443)), own: { address: `${address}:8443`, port: 3999 } }, { state: 'off', address: `${address}:8443` }],
  ];
  for (const [given, expected] of cases) {
    const { reach, tail } = setUp(given);
    assert.deepEqual(await reach.look(), { ...expected, funnel: false });
    assert.deepEqual(tail.calls, []);
  }
});

test('open to the whole internet is said in every state, on whatever port and from an open terminal', async () => {
  const funnel = { TCP: { 8443: { HTTPS: true } }, Web: { [`${name}:8443`]: { Handlers: { '/': { Proxy: 'http://localhost:3010' } } } }, AllowFunnel: { [`${name}:8443`]: true } };
  for (const ways of [funnel, { Foreground: { s: funnel } }]) assert.equal((await setUp({ ways }).reach.look()).funnel, true);
  const other = { ...funnel, Web: { [`${name}:8443`]: { Handlers: { '/': { Proxy: 'http://localhost:9' } } } } };
  assert.equal((await setUp({ ways: other }).reach.look()).funnel, false);
});

test('switching on lets the address in, switching off takes it back; only Serve is ever used', async () => {
  const { reach, tail } = setUp();
  assert.equal(reach.address(), null);
  assert.equal((await reach.switchOn()).state, 'on');
  assert.equal(reach.address(), address);
  assert.equal((await reach.switchOff()).state, 'off');
  assert.equal(reach.address(), null);
  assert.deepEqual(tail.calls, ['serve --bg --https=443 http://127.0.0.1:3010', 'serve --https=443 off']);
});

test('what serves something else is left alone: the phone gets an address with another port', async () => {
  const { reach, tail } = setUp({ ways: leads(other) });
  assert.equal((await reach.switchOn()).state, 'on');
  assert.equal(reach.address(), `${address}:8443`);
  assert.equal((await reach.switchOff()).state, 'off');
  assert.deepEqual(tail.calls, ['serve --bg --https=8443 http://127.0.0.1:3010', 'serve --https=8443 off']);
  assert.deepEqual(tail.ways, leads(other));
});

test('the address of a program that runs no more is taken only on a word that names it', async () => {
  const dead = [...spare, 8080];
  const { reach, tail } = setUp({ ways: leads(other), dead });
  assert.deepEqual(await reach.look(), { state: 'off', address: `${address}:8443`, funnel: false, gone: { address, by: other } });
  await reach.switchOn('http://127.0.0.1:9999');
  assert.deepEqual([tail.calls, reach.address()], [[], null], 'the person saw another program there');
  assert.equal((await reach.switchOn(other)).state, 'on');
  assert.deepEqual([tail.calls, reach.address()], [['serve --bg --https=443 http://127.0.0.1:3010'], address]);

  const back = setUp({ ways: leads(other) });
  await back.reach.switchOn(other);
  assert.deepEqual(back.tail.calls, [], 'it runs again');
});

test('an address is not called left behind when more hangs on it or nobody here can tell', async () => {
  const dead = [...spare, 8080];
  const way = leads(other);
  const place = `${name}:443`;
  const cases = [
    { ...way, Web: { [place]: { Handlers: { '/': { Proxy: other }, '/api': { Proxy: 'http://127.0.0.1:9' } } } } },
    { ...way, AllowFunnel: { [place]: true } },
    { Foreground: { s: way } },
    leads('http://192.168.1.5:8080'),
  ];
  for (const ways of cases) assert.equal((await setUp({ ways, dead }).reach.look()).gone, undefined);
});

test('a refusal shows the link or the words of Tailscale and lets nothing in, whatever the command says of itself', async () => {
  const link = 'https://login.tailscale.com/f/serve?node=n1';
  const asked = setUp({ serve: () => `Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   ${link}\n` });
  assert.deepEqual(await asked.reach.switchOn(), { state: 'not-allowed', link, funnel: false });
  const refused = setUp({ serve: () => `access denied ${'x'.repeat(900)}` });
  const answer = await refused.reach.switchOn();
  assert.ok(answer.state === 'failed' && answer.words.startsWith('access denied') && answer.words.length === 500);
  assert.deepEqual([asked.reach.address(), refused.reach.address()], [null, null]);
  const late = setUp({
    serve: (tail) => {
      tail.ways = leads('http://127.0.0.1:3010');
      return link;
    },
  });
  assert.equal((await late.reach.switchOn()).state, 'on', 'it was allowed while the command waited');
});
