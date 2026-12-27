import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { WebSocket } from 'ws';
import { openHouse, until, type House } from '../../tests/house.ts';
import { nameOfBrowser } from '../devices.ts';
import { createPairing } from '../pairing.ts';

const houses: House[] = [];
const open = async (...options: Parameters<typeof openHouse>) => {
  const house = await openHouse(...options);
  houses.push(house);
  return house;
};
afterEach(() => houses.splice(0).forEach((house) => house.close()));

const wrong = (code: string) => `${code.slice(0, 8)}${code.endsWith('A') ? 'B' : 'A'}`;

test('a code works once, also when it is typed carelessly or pasted as a link', () => {
  const pairing = createPairing();
  const { code } = pairing.make(null);
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(pairing.spend(code, () => 'in'), 'in');
  assert.equal(pairing.spend(code, () => 'in'), null);
  for (const typed of [(text: string) => ` ${text.toLowerCase().replace('-', ' ')} `, (text: string) => `https://mac.example/#in=${text}`])
    assert.equal(pairing.spend(typed(pairing.make(null).code), () => 'in'), 'in');
});

test('a code ends after 5 minutes', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const pairing = createPairing();
  const codes = [pairing.make(null), pairing.make(null)];
  assert.equal(codes[0]!.until, 1_000_000 + 5 * 60_000);
  t.mock.timers.setTime(1_000_000 + 5 * 60_000 - 1);
  assert.equal(pairing.spend(codes[0]!.code, () => 'in'), 'in');
  t.mock.timers.setTime(1_000_000 + 5 * 60_000);
  assert.equal(pairing.spend(codes[1]!.code, () => 'in'), null);
});

test('8 wrong tries end that one code and no other; text that is no code counts against nobody', () => {
  const pairing = createPairing();
  const [first, second] = [pairing.make(null).code, pairing.make(null).code];
  for (let n = 0; n < 100; n++) assert.equal(pairing.spend('0000-0000', () => 'in'), null);
  for (let n = 0; n < 7; n++) assert.equal(pairing.spend(wrong(second), () => 'in'), null);
  assert.equal(pairing.spend(second, () => 'in'), 'in', 'the eighth try is the right one');
  for (let n = 0; n < 8; n++) assert.equal(pairing.spend(wrong(first), () => 'in'), null);
  assert.equal(pairing.spend(first, () => 'in'), null);
});

test('a code stays good when the device could not be written down', () => {
  const pairing = createPairing();
  const { code } = pairing.make(null);
  assert.throws(() => pairing.spend(code, () => { throw new Error('disk full'); }), /disk full/);
  assert.equal(pairing.spend(code, () => 'in'), 'in');
});

test('a code leads to the address for the phone only as long as that address leads here', async () => {
  const name = 'mac.example.ts.net';
  let leadsTo: string | null = null;
  const house = await open({
    run: async (_, args) => {
      if (args[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${name}.` }, CertDomains: [name] });
      if (args[1] === 'status') return JSON.stringify(leadsTo ? { TCP: { 443: { HTTPS: true } }, Web: { [`${name}:443`]: { Handlers: { '/': { Proxy: leadsTo } } } } } : {});
      leadsTo = args.at(-1)!;
      return '';
    },
  });
  const { token } = await house.pair();
  const linkNow = async () => (await house.ask('/api/codes', { method: 'POST', token })).body.link.split('/#')[0];
  assert.equal(await linkNow(), house.address);
  assert.equal((await house.ask('/api/reach', { method: 'POST', body: { on: true }, token })).body.state, 'on');
  assert.equal(await linkNow(), `https://${name}`);
  leadsTo = 'http://192.168.1.5:80';
  assert.equal(await linkNow(), house.address, 'another program has it now');
});

test('a browser gets its token as a cookie no script can read, a program in the answer; the file holds only a hash', async () => {
  const house = await open();
  const pair = (headers: Record<string, string>) =>
    house.ask('/api/pair', { method: 'POST', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU) Version/19.0 Safari/604', ...headers }, body: { code: house.door.linkIn() } });

  const browser = await pair({ origin: house.address });
  const cookie = browser.headers['set-cookie']![0]!;
  assert.match(cookie, /^cindertrack-\d+=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
  assert.equal(browser.body.token, undefined);
  assert.equal(browser.body.device.name, 'iPhone · Safari');
  assert.equal((await house.ask('/api/devices', { headers: { cookie: `other=1; ${cookie.split(';')[0]}`, 'x-cindertrack-proof': await house.proof(browser.body.key) } })).status, 200);

  const program = await pair({});
  assert.equal(program.headers['set-cookie'], undefined);
  assert.match(program.body.token, /^[\w-]{43}$/);
  for (const token of [program.body.token, cookie.match(/=([\w-]+)/)![1]])
    assert.ok(!JSON.stringify(house.store.devices.list()).includes(token));
});

/** All ways in, with what somebody has. */
async function waysIn(house: House, headers: Record<string, string>, token = '', protocols: string[] = []) {
  const line = async (where: string, word: object) => {
    const socket = new WebSocket(`ws://127.0.0.1:${house.port}${where}`, protocols, { headers });
    socket.on('open', () => socket.send(JSON.stringify(word)));
    const first = await new Promise((resolve) => {
      socket.on('message', (data) => resolve(JSON.parse(data.toString()).type));
      socket.on('error', () => resolve('refused'));
    });
    socket.terminate();
    return first;
  };
  return {
    api: (await house.ask('/api/devices', { headers, ...(token && { token }) })).status,
    live: await line('/live', { type: 'hello', token, visible: false }),
    shells: await line('/shells', { type: 'join', after: null, led: false, token }),
    side: await line('/live/side', {}),
  };
}
const side = () => ({ routes: [], lines: { '/live/side': (socket: WebSocket) => socket.send('{"type":"side"}') } });
const allIn = { api: 200, live: 'lists', shells: 'shells', side: 'side' };
const allOut = { api: 401, live: 'bye', shells: 'bye', side: 'refused' };

test('the cookie, which goes to every port of this computer, opens nothing alone; with the proof of the page everything', async () => {
  const house = await open({ more: side });
  const { cookie, key } = await house.page();
  const proof = await house.proof(key);
  const token = cookie.split('=')[1]!;
  assert.deepEqual(await waysIn(house, { cookie }), allOut);
  assert.deepEqual(await waysIn(house, {}, token), allOut, 'nor as the token of a program');
  assert.deepEqual(await waysIn(house, { cookie, 'x-cindertrack-proof': key }), allOut);
  assert.deepEqual(await waysIn(house, { 'x-cindertrack-proof': proof }), allOut, 'nor the proof alone');
  assert.equal((await house.ask('/api/door', { method: 'POST', headers: { cookie } })).body.key, undefined, 'and nobody gets the key for it');
  assert.deepEqual(await waysIn(house, { cookie, 'x-cindertrack-proof': proof }), allIn);
  assert.deepEqual(await waysIn(house, { cookie }, '', ['cindertrack', proof]), { ...allIn, api: 401 }, 'as a browser says it on a line');
});

test('what a page says to one core is worth nothing to the next one', async () => {
  const [first, second] = [await open(), await open()];
  const { cookie, key, id } = await first.page();
  const device = first.store.devices.list().find((one) => one.id === id)!;
  second.store.devices.add(device);
  const moved = cookie.replace(String(first.port), String(second.port));
  const ask = async (proof: string) => (await second.ask('/api/devices', { headers: { cookie: moved, 'x-cindertrack-proof': proof } })).status;
  assert.deepEqual([await ask(await first.proof(key)), await ask(await second.proof(key))], [401, 200]);
});

test('a ticket opens the one address it was made for, to be read, for two days, and only with the cookie', async (t) => {
  const house = await open();
  writeFileSync(path.join(house.folder, 'a.txt'), 'words');
  writeFileSync(path.join(house.folder, 'b.txt'), 'others');
  const { cookie, key } = await house.page();
  const at = (name: string) => `/api/projects/p/files/bytes?path=${name}`;
  const day = Math.floor(Date.now() / 86_400_000);
  const ticket = (address: string, on = day) => `ticket=${on}.${createHmac('sha256', key).update(`file ${on} ${address}`).digest('hex').slice(0, 32)}`;
  const ask = async (address: string, headers: Record<string, string> = { cookie }, method = 'GET') => (await house.ask(address, { headers, method })).status;
  assert.equal(await ask(`${at('a.txt')}&${ticket(at('a.txt'))}`), 200);
  assert.equal(await ask(at('a.txt')), 401);
  assert.equal(await ask(`${at('b.txt')}&${ticket(at('a.txt'))}`), 401, 'another file');
  assert.equal(await ask(`${at('a.txt')}&${ticket(at('a.txt'))}&path=b.txt`), 401, 'something added');
  assert.equal(await ask(`${at('a.txt')}&${ticket(at('a.txt'))}`, {}), 401, 'no cookie');
  assert.equal(await ask(`/api/devices?${ticket('/api/devices')}`), 401, 'no file');
  const changed = '/api/projects/p/git/picture?path=a.png&side=new';
  assert.notEqual(await ask(`${changed}&${ticket(changed)}`), 401, 'a picture among the changes');
  assert.deepEqual([await ask(`${at('a.txt')}&${ticket(at('a.txt'), day - 2)}`), await ask(`${at('a.txt')}&${ticket(at('a.txt'), day + 2)}`)], [401, 401]);
});

test('a page signed in before there were keys goes on, gets one, and from its first proof on the cookie alone is worth nothing', async () => {
  const house = await open({ more: side });
  const { cookie, id } = await house.page();
  house.store.devices.change(id, { pageKey: null });
  assert.deepEqual(await waysIn(house, { cookie }), allIn, 'the old page that is still open');
  const door = () => house.ask('/api/door', { method: 'POST', headers: { cookie } }).then(({ body }) => body.key as string | undefined);
  const key = await door();
  assert.equal(await door(), key, 'the answer may have been lost, and two pages may ask');
  // A key of a core that ended before the page had proved it.
  assert.equal((await waysIn(house, { cookie, 'x-cindertrack-proof': await house.proof('lost') })).api, 401);
  assert.deepEqual(await waysIn(house, { cookie, 'x-cindertrack-proof': await house.proof(key!) }), allIn);
  assert.deepEqual(await waysIn(house, { cookie }), allOut);
  assert.equal(await door(), undefined);
});

test('over https the cookie is Secure, and it is set anew when the page opens', async () => {
  const house = await open();
  house.store.settings.set('all', 'reach', { address: 'https://mac.example.ts.net', port: house.port });
  const headers = { host: 'mac.example.ts.net', origin: 'https://mac.example.ts.net' };
  const { headers: got } = await house.ask('/api/pair', { method: 'POST', headers, body: { code: house.door.linkIn() } });
  assert.match(got['set-cookie']![0]!, /; Secure$/);
  const again = await house.ask('/', { headers: { host: 'mac.example.ts.net:443', cookie: got['set-cookie']![0]!.split(';')[0]! } });
  assert.deepEqual(again.headers['set-cookie'], got['set-cookie']);
  assert.equal((await house.ask('/', { headers: { host: 'mac.example.ts.net', cookie: `cindertrack-${house.port}=no` } })).headers['set-cookie'], undefined);
});

test('two at once with one code: one gets in. A device that is in already does not spend it', async () => {
  const house = await open();
  const { token } = await house.pair();
  const code = house.door.linkIn();
  assert.equal((await house.ask('/api/pair', { method: 'POST', token, body: { code } })).status, 200);
  const both = await Promise.all([1, 2].map(() => house.ask('/api/pair', { method: 'POST', body: { code } })));
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 400]);
  assert.equal(house.store.devices.list().length, 2);
});

test('a device makes a code with a picture; the computer itself does with its secret, which opens nothing else', async () => {
  const house = await open();
  const { token } = await house.pair();
  const { body } = await house.ask('/api/codes', { method: 'POST', token });
  assert.equal(body.link, `${house.address}/#in=${body.code}`);
  assert.match(body.picture, /^<svg/);
  const { secret } = house.door;
  assert.equal((await house.ask('/api/codes', { method: 'POST', token: secret })).status, 200);
  assert.equal((await house.ask('/api/devices', { token: secret })).status, 401);
});

test('taking a device off ends its codes; taking off all others ends all codes but those of this one', async () => {
  const house = await open();
  const [mine, other] = [await house.pair('Mine'), await house.pair('Other')];
  const codeOf = async (token: string) => (await house.ask('/api/codes', { method: 'POST', token })).body.code;
  const works = async (code: string) => (await house.ask('/api/pair', { method: 'POST', body: { code } })).status === 200;

  const [byOther, byMine, byComputer] = [await codeOf(other.token), await codeOf(mine.token), house.door.linkIn()];
  await house.ask(`/api/devices/${other.id}`, { method: 'DELETE', token: mine.token });
  assert.equal(await works(byOther), false);
  assert.equal((await house.ask('/api/devices', { method: 'DELETE', token: mine.token })).status, 200);
  assert.equal(await works(byComputer), false);
  assert.equal(await works(byMine), true);
});

test('a device taken off is cut off at once: its live line and a request that is half sent', async () => {
  const house = await open();
  const [mine, other] = [await house.pair(), await house.pair()];
  const line = house.connect(other.token, 'c');
  await until(() => line.frames.length > 0);

  const half = request({ port: house.port, host: '127.0.0.1', path: '/api/reach', method: 'POST', headers: { authorization: `Bearer ${other.token}`, 'content-length': 20 } });
  const reached = once(house.http, 'request');
  half.write('{"on"');
  const cut = once(half, 'error');
  await reached;

  assert.equal((await house.ask(`/api/devices/${other.id}`, { method: 'DELETE', token: mine.token })).status, 200);
  await cut;
  await until(() => line.closed !== null);
  assert.equal(line.closed!.code, 4401);
  assert.equal(line.of('bye')[0]!.error.code, 'signed-out');
  assert.equal((await house.ask('/api/devices', { token: other.token })).status, 401);
});

test('what a device sends after it was taken off is not carried out, though its line is not closed on its side yet', async () => {
  const acts: string[] = [];
  const house = await open({ act: async (action) => void acts.push(action.type) });
  const { id, token } = await house.pair();
  const line = house.connect(token, 'c');
  await until(() => line.frames.length > 0);
  line.send({ type: 'do', id: '1', action: { type: 'seen', chatId: 'c' } });
  await until(() => acts.length === 1);
  line.socket.pause();
  await house.ask('/api/devices', { method: 'DELETE', token: (await house.pair()).token });
  assert.deepEqual(house.store.devices.list().map((device) => device.id === id), [false]);
  line.send({ type: 'do', id: '2', action: { type: 'stop', chatId: 'c' } });
  line.socket.resume();
  await until(() => line.closed !== null);
  assert.deepEqual(acts, ['seen']);
});

test('signing out: this device still hears that it worked, and its browser forgets the chats', async () => {
  const house = await open();
  const { id, token } = await house.pair();
  const { status, headers } = await house.ask(`/api/devices/${id}`, { method: 'DELETE', token });
  assert.equal(status, 200);
  assert.equal(headers['clear-site-data'], '"cache"');
  assert.match(headers['set-cookie']![0]!, /=; Path=\/; Max-Age=0/);
  assert.equal((await house.ask('/api/devices', { token })).status, 401);
});

test('a device that was away for 90 days is out; using it starts the time anew, written once a minute at most', async (t) => {
  const house = await open();
  const { token } = await house.pair();
  const start = Date.now();
  const day = 24 * 60 * 60_000;
  t.mock.timers.enable({ apis: ['Date'], now: start + 30_000 });
  const status = async () => (await house.ask('/api/devices', { token })).status;
  const seenAt = () => house.store.devices.list()[0]!.seenAt;
  const first = seenAt();
  assert.equal(await status(), 200);
  assert.equal(seenAt(), first);
  for (const days of [89, 178]) {
    t.mock.timers.setTime(start + days * day);
    assert.equal(await status(), 200);
    assert.equal(seenAt(), start + days * day);
  }
  t.mock.timers.setTime(start + (178 + 91) * day);
  assert.equal(await status(), 401);
  assert.deepEqual(house.store.devices.list(), []);
});

test('a store that cannot answer is an error of the server and signs nobody out; "last here" may fail', async (t) => {
  let broken: 'read' | 'write' | null = null;
  const fail = (when: string) => {
    if (broken === when) throw new Error('database is locked');
  };
  const house = await open({
    ports: (ports) => ({
      ...ports,
      devices: {
        ...ports.devices,
        byTokenHash: (hash) => (fail('read'), { ...ports.devices.byTokenHash(hash)!, seenAt: Date.now() - 120_000 }),
        change: (id, part) => (fail('write'), ports.devices.change(id, part)),
      },
    }),
  });
  const said = t.mock.method(console, 'error', () => {});
  const { token } = await house.pair();
  broken = 'write';
  assert.equal((await house.ask('/api/devices', { token })).status, 200);
  broken = 'read';
  assert.equal((await house.ask('/api/devices', { token })).status, 500);
  assert.equal(said.mock.callCount(), 2);
});

test('the list of devices: names, this one, who is here now', async () => {
  const house = await open();
  const [mine, other] = [await house.pair('Mine'), await house.pair('Other')];
  const line = house.connect(other.token, 'c');
  await until(() => line.frames.length > 0);
  await house.ask(`/api/devices/${other.id}`, { method: 'POST', token: mine.token, body: { name: `  ${'📱'.repeat(80)}\u202e ` } });
  const { body } = await house.ask('/api/devices', { token: mine.token });
  const [first, second] = [mine, other].map(({ id }) => body.find((device: { id: string }) => device.id === id));
  assert.deepEqual([first.name, first.self, first.here, first.rings], ['Mine', true, false, false]);
  assert.deepEqual([second.name, second.self, second.here], [`${'📱'.repeat(59)}…`, false, true]);
  assert.ok(!('tokenHash' in first));
  assert.equal((await house.ask('/api/devices/nobody', { method: 'POST', token: mine.token, body: { name: 'x' } })).status, 404);
});

test('a browser is named by its machine and its kind', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
  assert.equal(nameOfBrowser(`${mac} Chrome/140.0 Safari/537.36`), 'Mac · Chrome');
  assert.equal(nameOfBrowser(`${mac} Chrome/140.0 Safari/537.36 Edg/140.0`), 'Mac · Edge');
  assert.equal(nameOfBrowser('Mozilla/5.0 (Linux; Android 16) Gecko/140 Firefox/140'), 'Android · Firefox');
  assert.equal(nameOfBrowser('curl/8'), 'Device');
});
