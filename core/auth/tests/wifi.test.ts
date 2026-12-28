import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { test } from 'node:test';
import { openHouse } from '../../tests/house.ts';
import { createWifi, networkIn, routersOfLinux, routersOfMac, routersOfWindows, type Network } from '../wifi.ts';
import { pageOver } from './over-wifi.ts';

const card = (address: string, mac = '0a:00:00:00:00:01') => ({ address, mac, family: 'IPv4' as const, internal: false, netmask: '255.255.255.0', cidr: `${address}/24` });
const macTable = `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            link#20            UCSg                utun4
default            192.168.1.1        UGScg                 en0
default            10.0.0.1           UGScIg                en7
127                127.0.0.1          UCS                   lo0
192.168.1          link#14            UCS                   en0      !
192.168.1.1        a4:2b:0:9:c:de     UHLWIir               en0   1175
`;

test('the home network is the first way out over a card of its own, known by the card of its router', () => {
  const home = { ip: '192.168.1.1', by: 'en0', card: 'a4:2b:00:09:0c:de' };
  // The VPN is no way to a router, and the cable of the second rank comes after the Wi-Fi.
  assert.deepEqual(routersOfMac(macTable), [home, { ip: '10.0.0.1', by: 'en7', card: null }]);
  const routes = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\neth0\t00000000\t0100000A\t0003\t0\t0\t700\nwlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\nwlan0\t0001A8C0\t00000000\t0001\t0\t0\t600\n';
  const cards = 'IP address       HW type     Flags       HW address            Mask     Device\n192.168.1.1      0x1         0x2         a4:2b:00:09:0c:de     *        wlan0\n10.0.0.1         0x1         0x0         00:00:00:00:00:00     *        eth0\n';
  assert.deepEqual(routersOfLinux(routes, cards), [{ ...home, by: 'wlan0' }, { ip: '10.0.0.1', by: 'eth0', card: null }]);
  const print = '\r\nIPv4-Routentabelle\r\nAktive Routen:\r\n     Netzwerkziel    Netzwerkmaske          Gateway    Schnittstelle Metrik\r\n          0.0.0.0          0.0.0.0         10.0.0.1         10.0.0.7     55\r\n          0.0.0.0          0.0.0.0      192.168.1.1      192.168.1.5     35\r\n';
  const arp = '\r\nSchnittstelle: 192.168.1.5 --- 0xb\r\n  Internetadresse       Physische Adresse     Typ\r\n  192.168.1.1           a4-2b-00-09-0c-de     dynamisch\r\n\r\nSchnittstelle: 10.0.0.7 --- 0xc\r\n  Internetadresse       Physische Adresse     Typ\r\n  10.0.0.9              00-11-22-33-44-55     dynamisch\r\n';
  assert.deepEqual(routersOfWindows(print, arp), [{ ...home, by: '192.168.1.5' }, { ip: '10.0.0.1', by: '10.0.0.7', card: null }]);
  assert.deepEqual([routersOfMac(''), routersOfLinux('', ''), routersOfWindows('', '')], [[], [], []]);

  const all = { lo0: [{ ...card('127.0.0.1'), internal: true }], utun4: [card('10.8.0.2', '00:00:00:00:00:00')], bridge100: [card('192.168.64.1')], en7: [card('10.0.0.7')], en0: [card('192.168.1.5')], public: [card('8.8.4.4')] };
  assert.deepEqual(networkIn(all, routersOfMac(macTable)), { ip: '192.168.1.5', id: home.card, router: home.ip });
  assert.deepEqual(networkIn(all, routersOfWindows(print, arp)), { ip: '192.168.1.5', id: home.card, router: home.ip });
  assert.equal(networkIn(all, [{ ip: '10.8.0.1', by: 'utun4', card: null }, { ip: '8.8.4.1', by: 'public', card: null }]), null);
  assert.equal(networkIn(all, []), null);
  // Two networks of the same range are told apart by nothing else, so one whose router is not known is none that was named.
  assert.equal(networkIn(all, [{ ...home, card: null }])?.id, null);
});

/** A way in at this computer's own address, for which no network is needed. */
async function door(t: { after(work: () => void): void }) {
  const http = createServer((_, response) => response.end('in'));
  http.on('upgrade', (_, line) => line.write('HTTP/1.1 101 Switching Protocols\r\n\r\n'));
  const kept = new Map<string, unknown>();
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as AddressInfo;
  await new Promise((resolve) => free.close(resolve));
  const now = { network: { ip: '127.0.0.1', id: 'home' } as Network | null };
  const make = () => {
    const wifi = createWifi({ settings: { get: (row: string) => kept.get(row) ?? null, set: (row: string, value: unknown) => void kept.set(row, value) } as never, http: http as Server, port, networkNow: async () => now.network, every: 1e6 });
    t.after(wifi.close);
    return wifi;
  };
  const says = () => fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' } }).then((answer) => answer.text(), () => 'nobody');
  return { make, now, says, port };
}

test('it is open only in the networks that were named, and closes with its lines when the computer is carried elsewhere', async (t) => {
  const { make, now, says, port } = await door(t);
  const wifi = make();
  assert.deepEqual([await wifi.look(), wifi.address(), await says()], [{ state: 'off', address: `http://127.0.0.1:${port}` }, null, 'nobody']);
  assert.deepEqual(await wifi.turn(true), { state: 'on', address: `http://127.0.0.1:${port}` });
  assert.deepEqual([wifi.address(), await says()], [`http://127.0.0.1:${port}`, 'in']);

  const line = connect(port, '127.0.0.1');
  line.write('GET / HTTP/1.1\r\nhost: here\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n');
  assert.match(String((await once(line, 'data'))[0]), /^HTTP\/1.1 101/);
  line.on('error', () => {}).resume();
  const ended = once(line, 'close');
  await wifi.look();
  assert.equal(await says(), 'in');
  now.network = { ip: '127.0.0.1', id: 'a café, at the same address' };
  assert.equal((await wifi.look()).state, 'off');
  assert.deepEqual([wifi.address(), await says()], [null, 'nobody']);
  await ended;

  now.network = null;
  assert.deepEqual(await wifi.look(), { state: 'no-network' });
  now.network = { ip: '127.0.0.1', id: 'home' };
  assert.equal((await wifi.look()).state, 'on');
  wifi.close();
  assert.equal(await says(), 'nobody');

  // The next start of the app knows it, until it is closed for this network.
  const next = make();
  assert.equal((await next.look()).state, 'on');
  assert.equal((await next.turn(false)).state, 'off');
  assert.equal(await says(), 'nobody');
  assert.equal((await make().look()).state, 'off');
});

test('a network whose router cannot be told is opened by no press, and what is open there is closed for good by one', async (t) => {
  const { make, now, says } = await door(t);
  const wifi = make();
  now.network = { ip: '127.0.0.1', id: null };
  assert.deepEqual(await wifi.turn(true), { state: 'not-known' });
  assert.equal(await says(), 'nobody');
  now.network = { ip: '127.0.0.1', id: 'home' };
  assert.equal((await wifi.look()).state, 'off', 'nothing was kept');
  await wifi.turn(true);
  now.network = { ip: '127.0.0.1', id: null };
  assert.deepEqual(await wifi.turn(false), { state: 'not-known' });
  now.network = { ip: '127.0.0.1', id: 'home' };
  assert.equal((await wifi.look()).state, 'off');
  assert.equal(await says(), 'nobody');
});

test('closed while it opens, nobody listens on', async (t) => {
  const { make, says } = await door(t);
  const wifi = make();
  const opening = wifi.turn(true);
  wifi.close();
  await opening;
  assert.deepEqual([wifi.address(), await says()], [null, 'nobody']);
});

test('an address that somebody else has is said, and not taken', async (t) => {
  const { make, port } = await door(t);
  const other = createServer().listen(port, '127.0.0.1');
  t.after(() => void other.close());
  await once(other, 'listening');
  const wifi = make();
  const { state, words } = (await wifi.turn(true)) as { state: string; words: string };
  assert.equal(state, 'failed');
  assert.match(words, /EADDRINUSE/);
  assert.equal(wifi.address(), null);
});

const here = Object.values(networkInterfaces()).flat().find((its) => its?.family === 'IPv4' && !its.internal && !/^(?:00:){5}00$/.test(its.mac))?.address;

test('whoever listens in the Wi-Fi can do nothing with what went by', { skip: !here && 'this computer is in no network' }, async (t) => {
  const house = await openHouse({ networkNow: async () => ({ ip: here!, id: 'home' }) });
  t.after(() => house.close());
  const { token } = await house.pair();
  const own = async (where: string, body: object) => (await house.ask(where, { method: 'POST', token, body })).body;
  const { address } = await own('/api/wifi', { on: true });

  // A usual code is as it was, also while this way is open: it is typed on this computer, and in its command line.
  const usual = await own('/api/codes', {});
  assert.match(usual.link, /^http:\/\/127\.0\.0\.1:\d+\/#in=[A-Z2-9-]{9}$/);
  assert.equal((await house.ask('/api/pair', { method: 'POST', body: { code: usual.code } })).status, 200);

  const { link, code: shown } = await own('/api/codes', { way: 'wifi' });
  assert.ok(link.startsWith(`${address}/#in=${shown}&with=`));
  const { pair, signIn } = pageOver(link);
  // The code alone, as one who has heard or seen it would send it, and a usual one that was typed.
  assert.equal((await pair({ proof: undefined })).status, 400);
  assert.equal((await pair({ proof: 'ab'.repeat(32) })).status, 400);
  assert.equal((await pair({ code: house.door.codeIn(), proof: undefined })).status, 400);
  const page = await signIn();
  assert.equal(page.paired.key, undefined, 'the key is not sent, for both have it');
  assert.equal((await pair({})).status, 400, 'once');
  assert.deepEqual([page.met.key, page.met.isOverheard], [undefined, true]);

  const get = async (where: string, headers: Record<string, string>) => (await fetch(address + where, { headers })).status;
  const { cookie } = page;
  const first = page.proof('GET', '/api/devices');
  assert.equal(await get('/api/devices', { cookie, 'x-cindertrack-proof': first }), 200);
  for (const [what, proof] of Object.entries({
    'the same once more': first, 'one for another address': page.proof('GET', '/api/chats'), 'one for something else': page.proof('POST', '/api/devices'),
    'an old one': page.proof('GET', '/api/devices', Date.now() - 6 * 60_000), 'the usual proof, which stays the same': page.usual,
  })) assert.equal(await get('/api/devices', { cookie, 'x-cindertrack-proof': proof }), 401, what);
  assert.equal(await get('/api/devices', { cookie }), 401, 'the cookie alone');
  assert.equal(await get('/api/devices', { authorization: `Bearer ${token}` }), 403, 'a program');

  assert.equal((await own('/api/wifi', { on: false })).state, 'off');
  await assert.rejects(fetch(address));
});
