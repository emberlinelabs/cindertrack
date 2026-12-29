import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReach, type Run } from '../reach.ts';

const name = 'mac.example.ts.net';
const address = `https://${name}`;

/** A Tailscale of our own: `ways` is what it serves, `answers` what its commands do. */
function setUp(given: { state?: string; certs?: string[]; ways?: object; serve?: (tail: { ways: object }, what: string) => string | Promise<string>; version?: string; missing?: string[]; own?: object; dead?: number[] } = {}) {
  const tail = { ways: given.ways ?? {}, calls: [] as string[], state: given.state ?? 'Running' };
  const kept = new Map<string, unknown>(given.own ? [['reach', given.own]] : []);
  const run: Run = async (program, args) => {
    if (given.missing?.includes(program)) return null;
    const what = args.join(' ');
    if (what.startsWith('status')) return JSON.stringify({ Version: given.version ?? '1.72.0-t1c4d5e6f7', BackendState: tail.state, Self: { DNSName: `${name}.` }, CertDomains: given.certs ?? [name] });
    if (what === 'serve status --json') return JSON.stringify(tail.ways);
    tail.calls.push(what);
    if (given.serve) return given.serve(tail, what);
    const door = Number(what.match(/--https=(\d+)/)![1]);
    const { [door]: _, ...rest } = byDoor(tail.ways);
    tail.ways = both(...Object.values(rest), ...(what.endsWith('off') ? [] : [leads('http://127.0.0.1:3010', door, what.startsWith('funnel'))]));
    return '';
  };
  const settings = { get: (key: string) => kept.get(key) ?? null, set: (key: string, value: unknown) => void kept.set(key, value) };
  const shut: (string | null)[] = [];
  return { tail, kept, shut, reach: createReach({ settings, port: 3010, run, shut: () => void shut.push(tail.calls.at(-1) ?? null), isDead: async (_, port) => (given.dead ?? spare).includes(port) }) };
}
/** Where nothing of this computer listens. */
const spare = [8443, 8444, 8445, 8446, 8447];
type Served = { TCP: Record<string, object>; Web: Record<string, object>; AllowFunnel?: Record<string, boolean> };
const leads = (target: string, door = 443, isOpen = false): Served => ({ TCP: { [door]: { HTTPS: true } }, Web: { [`${name}:${door}`]: { Handlers: { '/': { Proxy: target } } } }, ...(isOpen && { AllowFunnel: { [`${name}:${door}`]: true } }) });
const both = (...ways: Served[]): Served => ({ TCP: Object.assign({}, ...ways.map((way) => way.TCP)), Web: Object.assign({}, ...ways.map((way) => way.Web)), AllowFunnel: Object.assign({}, ...ways.map((way) => way.AllowFunnel)) });
const byDoor = (ways: object): Record<string, Served> => {
  const { TCP = {}, Web = {}, AllowFunnel = {} } = ways as Partial<Served>;
  return Object.fromEntries(Object.keys(TCP).map((door) => [door, { TCP: { [door]: TCP[door]! }, Web: { [`${name}:${door}`]: Web[`${name}:${door}`]! }, ...(AllowFunnel[`${name}:${door}`] && { AllowFunnel: { [`${name}:${door}`]: true } }) }]));
};
const other = 'http://127.0.0.1:8080';
const ours = { address, port: 3010 };
const toEnd = 'tailscale serve --https=443 off';
/** What is so where nobody has opened it to the internet, neither here nor by hand. */
const shutThere = { way: 'network', isOpen: false, funnel: false };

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
    assert.deepEqual(await reach.look(), { ...expected, ...shutThere });
    assert.deepEqual(tail.calls, []);
  }
});

test('open to the whole internet is said in every state, on whatever port and from an open terminal', async () => {
  const funnel = { TCP: { 8443: { HTTPS: true } }, Web: { [`${name}:8443`]: { Handlers: { '/': { Proxy: 'http://localhost:3010' } } } }, AllowFunnel: { [`${name}:8443`]: true } };
  for (const ways of [funnel, { Foreground: { s: funnel } }]) assert.equal((await setUp({ ways }).reach.look()).funnel, true);
  const other = { ...funnel, Web: { [`${name}:8443`]: { Handlers: { '/': { Proxy: 'http://localhost:9' } } } } };
  assert.equal((await setUp({ ways: other }).reach.look()).funnel, false);
  // Bytes handed on as they are carry no mark of where they came from, so that is no way of ours even at our own address.
  const bare = { TCP: { 443: { TCPForward: '127.0.0.1:3010', TerminateTLS: name } }, AllowFunnel: { [`${name}:443`]: true } };
  for (const own of [undefined, { address: null, open: address, port: 3010 }]) assert.equal((await setUp({ ways: bare, own }).reach.look()).funnel, true);
});

test('switching on lets the address in, switching off takes it back; the internet is not let in by it', async () => {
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
  assert.deepEqual(tail.ways, both(leads(other)));
});

test('the address of a program that runs no more is taken only on a word that names it', async () => {
  const dead = [...spare, 8080];
  const { reach, tail } = setUp({ ways: leads(other), dead });
  assert.deepEqual(await reach.look(), { state: 'off', address: `${address}:8443`, ...shutThere, gone: { address, by: other } });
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
  assert.deepEqual(await asked.reach.switchOn(), { state: 'not-allowed', link, ...shutThere });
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

test('to the internet it is opened by a wish of its own, and shut again it still leads the person\'s own devices here', async () => {
  const { reach, tail, kept, shut } = setUp({ ways: leads('http://127.0.0.1:3010'), own: ours });
  const anywhere = { state: 'on', address, toEnd, way: 'anywhere', isOpen: true, funnel: false };
  assert.deepEqual(await reach.switchOn(undefined, 'anywhere'), anywhere);
  assert.deepEqual([reach.address(), reach.isOpen()], [address, true]);
  assert.equal((kept.get('reach') as { address: unknown }).address, null, 'a version from before this lets nobody in at an address that is open to all');
  assert.deepEqual(await reach.switchOn(undefined, 'anywhere'), anywhere);
  assert.deepEqual(tail.calls, ['funnel --bg --https=443 http://127.0.0.1:3010'], 'once');
  assert.deepEqual(await reach.switchOn(), { ...anywhere, way: 'network', isOpen: false });
  assert.deepEqual([tail.calls.at(-1), reach.address(), reach.isOpen()], ['serve --bg --https=443 http://127.0.0.1:3010', address, false]);
  assert.deepEqual(shut, ['funnel --bg --https=443 http://127.0.0.1:3010'], 'our own door is shut before Tailscale is asked');
  await reach.switchOn(undefined, 'anywhere');
  assert.equal((await reach.switchOff()).state, 'off');
  assert.deepEqual([tail.ways, reach.address(), shut.length], [{ TCP: {}, Web: {}, AllowFunnel: {} }, null, 2]);
});

test('to the internet lead three ports alone: with others taken the address becomes another, and the one before leads here no more', async () => {
  const taken = both(leads(other), leads(other, 8443));
  const { reach, tail } = setUp({ ways: both(taken, leads('http://127.0.0.1:3010', 8444)), own: { address: `${address}:8444`, port: 3010 }, dead: [...spare, 10_000] });
  assert.equal((await reach.look()).state, 'on');
  const { state, isOpen } = await reach.switchOn(undefined, 'anywhere');
  assert.deepEqual([state, isOpen, reach.address()], ['on', true, `${address}:10000`]);
  assert.deepEqual(tail.calls, ['funnel --bg --https=10000 http://127.0.0.1:3010', 'serve --https=8444 off']);
  // Back in the network it stays where it is, for a phone has signed in there.
  await reach.switchOn();
  assert.deepEqual([(await reach.look()).state, reach.address()], ['on', `${address}:10000`]);
  const full = setUp({ ways: both(taken, leads(other, 10_000)) });
  assert.equal((await full.reach.switchOn(undefined, 'anywhere')).state, 'taken');
  assert.deepEqual([full.tail.calls, full.reach.isOpen()], [[], false]);
});

test('shut is shut, whatever Tailscale does: signed out, or when its command fails', async () => {
  const its = { ways: leads('http://127.0.0.1:3010', 443, true), own: { address: null, open: address, port: 3010 } };
  const away = setUp({ ...its, state: 'Stopped' });
  assert.deepEqual(await away.reach.look(), { state: 'not-connected', way: 'anywhere', isOpen: false, funnel: false }, 'it will be open again once Tailscale is back, and that is said');
  await away.reach.switchOn();
  assert.deepEqual([away.reach.isOpen(), away.shut.length], [false, 1]);
  away.tail.state = 'Running';
  assert.deepEqual(await away.reach.look(), { state: 'on', address, toEnd, way: 'network', isOpen: true, funnel: true }, 'Tailscale still has it open, which nobody asks for any more');
  const off = setUp({ ...its, state: 'Stopped' });
  await off.reach.switchOff();
  assert.deepEqual([off.reach.address(), off.reach.isOpen()], [null, false]);
  for (const act of ['switchOn', 'switchOff'] as const) {
    const refused = setUp({ ...its, serve: () => 'access denied' });
    assert.deepEqual(await refused.reach[act](), { state: 'failed', words: 'access denied', way: 'network', isOpen: true, funnel: true }, act);
    assert.deepEqual([refused.reach.isOpen(), refused.shut.length], [false, 1], act);
  }
});

test('what Tailscale does not allow is not kept as open; its link leads to where it can be allowed', async () => {
  const link = 'https://login.tailscale.com/f/funnel?node=n1';
  const { reach } = setUp({ ways: leads('http://127.0.0.1:3010'), own: ours, serve: () => `Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n   ${link}\n` });
  assert.deepEqual(await reach.switchOn(undefined, 'anywhere'), { state: 'not-allowed', link, ...shutThere });
  assert.deepEqual([reach.address(), reach.isOpen()], [address, false]);
});

test('a Funnel of somebody\'s own is said to be one until it is kept, and one that was ended by hand is said to lead nowhere', async () => {
  const { reach, tail } = setUp({ ways: leads('http://127.0.0.1:3010', 443, true), own: ours });
  assert.deepEqual(await reach.look(), { state: 'on', address, toEnd, way: 'network', isOpen: true, funnel: true });
  assert.deepEqual(await reach.switchOn(undefined, 'anywhere'), { state: 'on', address, toEnd, way: 'anywhere', isOpen: true, funnel: false });
  tail.ways = leads('http://127.0.0.1:3010');
  assert.deepEqual(await reach.look(), { state: 'on', address, toEnd, way: 'anywhere', isOpen: false, funnel: false });
  // Another one beside it is none that was asked for.
  tail.ways = both(leads('http://127.0.0.1:3010', 443, true), leads('http://127.0.0.1:3010', 8443, true));
  assert.equal((await reach.look()).funnel, true);
});

test('a close wins over every open that began before it, however slow Tailscale is, and an open after it over the close', async () => {
  const mine = 'http://127.0.0.1:3010';
  for (const close of ['switchOn', 'switchOff'] as const) for (const comesOff of [false, true]) {
    const slow = Promise.withResolvers<void>();
    const { reach, tail } = setUp({
      ways: leads(mine), own: ours,
      async serve(tail, what) {
        if (!what.startsWith('funnel')) return (tail.ways = what.endsWith('off') ? {} : leads(mine)), '';
        await slow.promise;
        if (!comesOff) return 'access denied';
        tail.ways = leads(mine, 443, true);
        return '';
      },
    });
    const opens = [reach.switchOn(undefined, 'anywhere'), reach.switchOn(undefined, 'anywhere')];
    while (tail.calls.length === 0) await new Promise((next) => setImmediate(next));
    assert.equal(reach.isOpen(), true, 'the stricter door stands before the address is open');
    const closed = reach[close]();
    assert.equal(reach.isOpen(), false, 'at once, before Tailscale has answered');
    slow.resolve();
    for (const open of opens) await open.then(() => assert.equal(reach.isOpen(), false));
    const { way, isOpen, funnel } = await closed;
    assert.deepEqual({ way, isOpen, funnel }, shutThere, `${close}, ${comesOff}`);
    assert.deepEqual([reach.isOpen(), reach.address(), isOpenIn(tail.ways)], [false, close === 'switchOff' ? null : address, false], `${close}, ${comesOff}`);
    if (!comesOff) continue;
    const [, , open] = [reach.switchOn(undefined, 'anywhere'), reach[close](), reach.switchOn(undefined, 'anywhere')];
    assert.deepEqual([(await open).isOpen, reach.isOpen(), isOpenIn(tail.ways)], [true, true, true]);
  }
});
const isOpenIn = (ways: { AllowFunnel?: object }) => Object.keys(ways.AllowFunnel ?? {}).length > 0;

test('a Tailscale that does not mark what comes from outside is told apart, and the internet is not let in with it', async () => {
  for (const version of ['1.70.0-tabc', '1.8.4', '0.100.0', 'date.20240701', '']) {
    const { reach, tail } = setUp({ ways: leads('http://127.0.0.1:3010'), own: ours, version });
    const known = { state: 'on', address, toEnd, ...shutThere, tooOld: true };
    assert.deepEqual(await reach.look(), known, version);
    assert.deepEqual(await reach.switchOn(undefined, 'anywhere'), known);
    assert.deepEqual([tail.calls, reach.isOpen()], [[], false]);
  }
  for (const version of ['1.72.0', '1.106.7-t6e0a772fa-gf98ee0bfd', '2.0.1']) assert.equal((await setUp({ version }).reach.look()).tooOld, undefined);
  // The way in the own network needs none of that.
  assert.equal((await setUp({ version: '1.60.0' }).reach.switchOn()).state, 'on');
});
