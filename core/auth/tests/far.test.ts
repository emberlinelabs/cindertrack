import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { afterEach, test } from 'node:test';
import { until } from '../../tests/house.ts';
import { createKeys } from '../../api/keys.ts';
import { systemClock } from '../../chats/clock.ts';
import { createGate } from '../gate.ts';
import { inNetwork, marked, name, openOutside, outside } from './outside.ts';

type Outside = Awaited<ReturnType<typeof openOutside>>;
const all: Outside[] = [];
const open = async (...options: Parameters<typeof openOutside>) => {
  const its = await openOutside(...options);
  all.push(its);
  return its;
};
afterEach(() => all.splice(0).forEach(({ house }) => house.close()));
const minute = 60_000;

/** All of an answer that somebody could compare, but for the time. */
const seen = ({ status, headers: { date, ...headers }, body }: Awaited<ReturnType<Outside['far']>>) => ({ status, headers, body });

test('a stranger gets the page that asks for a code, and the same answer for everything else', async () => {
  const { house, far, token, opened } = await open({ more: () => ({ routes: [], lines: {} }) });
  assert.deepEqual([opened.body.state, opened.body.way, opened.body.isOpen], ['on', 'anywhere', true]);
  const page = await far('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /The page/);
  assert.equal((await far('/assets/app-1a2b.js')).status, 200);

  const refused = seen(await far('/api/devices'));
  assert.deepEqual([refused.status, refused.body], [401, { error: { code: 'signed-out', text: 'This device is not signed in.' } }]);
  const post = { method: 'POST', body: { code: 'x' } };
  const others: [string, Parameters<Outside['far']>[1]?][] = [
    ['/api/nothing'], ['/api/state'], ['/api/reach'], ['/api/knocks'], ['/api/v1/goals'], ['/api'], ['/assets/gone.js'], ['/gone.txt'],
    ['/api/codes', post], ['/api/knocks/abc', post], ['/api/v1/goals', post], ['/mcp', post], ['/to/abcdefgh/mcp', post], ['/api/rounds/abc/call', post], ['/', post], ['/health', post],
    ['/', { method: 'DELETE' }], ['/api/devices', { method: 'PUT' }], ['/', { method: 'OPTIONS' }],
    // What a key, a program and the computer itself would show, and what somebody makes up.
    ['/api/devices', { headers: { authorization: `Bearer ${token}` } }], ['/', { headers: { authorization: `Bearer ${house.door.secret}` } }], ['/api/state', { headers: { authorization: `Bearer ${house.door.secret}` } }],
    ['/api/pair', { ...post, headers: { authorization: 'Bearer x' } }], ['/api/devices', { headers: { cookie: `cindertrack-${house.port}=${token}` } }],
    ['/', { headers: { host: 'evil.example' } }], ['/', { headers: { origin: 'https://evil.example' } }], ['/api/door', { method: 'POST', headers: { origin: 'https://evil.example' } }], ['/', { headers: { 'sec-fetch-site': 'cross-site' } }],
  ];
  for (const [where, ask] of others) {
    assert.deepEqual(seen(await far(where, ask)), refused, `${ask?.method ?? 'GET'} ${where} ${JSON.stringify(ask?.headers ?? {})}`);
  }
  // Every route there is, so that a new one is in it by itself.
  for (const { method, path, far: isForAll } of house.door.routes) {
    const where = path.replaceAll(/:\w+/g, 'abc');
    if (!isForAll) assert.deepEqual(seen(await far(where, { method, ...(method === 'POST' && { body: {} }) })), refused, `${method} ${path}`);
  }
  assert.deepEqual(house.door.routes.filter(({ far }) => far).map(({ path }) => path), ['/api/door', '/api/pair']);
  // Any address of a page is the page, whether there is something or not, and nothing says that all is well.
  for (const where of ['/health', '/chat/abc', '/mcp']) assert.deepEqual(seen(await far(where)), seen(page), where);
});

test('what the page asks for first tells a stranger neither how the core is called nor when it began', async () => {
  const { far, letIn, house } = await open();
  const ask = async (headers = {}) => (await far('/api/door', { method: 'POST', headers })).body;
  const one = await ask();
  assert.deepEqual(Object.keys(one).sort(), ['door', 'isFar', 'now']);
  // Always the same, in every core: a page that was signed out would take another one for a new core, and never hear that it is out.
  assert.equal((await ask({ cookie: `cindertrack-${house.port}=gone` })).door, one.door);
  assert.equal((await (await open()).far('/api/door', { method: 'POST' })).body.door, one.door);
  const { door } = (await house.ask('/api/door', { method: 'POST' })).body;
  assert.notEqual(one.door, door);
  const { headers } = await letIn();
  assert.equal((await ask({ cookie: headers.cookie })).door, door);
});

test('a code alone lets nobody in: the device shows two words, and one that is in is asked with them', async () => {
  const { pair, code, newTicket, asked, answer, house, far, shows } = await open();
  const [ticket, good] = [newTicket(), await code()];
  const agent = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU) Version/19.0 Safari/604' };
  const first = await pair({ code: good, ticket }, agent);
  assert.deepEqual([first.status, Object.keys(first.body), first.headers['set-cookie']], [200, ['waits'], undefined]);
  const { words, until: end } = first.body.waits;
  assert.match(words, /^[a-z]+ [a-z]+$/);
  assert.equal(house.store.devices.list().length, 1, 'nobody is in');
  const { open: [knock] } = await asked();
  assert.deepEqual({ ...knock, id: '' }, { id: '', name: 'iPhone · Safari', words, until: end, code: good.slice(0, 4) });
  assert.equal((await pair({ code: good, ticket: newTicket() })).body.error.code, 'bad-code', 'the code is spent');
  assert.deepEqual((await pair({ ticket })).body, first.body, 'it waits');

  assert.equal((await answer(knock!.id, true)).status, 200);
  assert.deepEqual((await asked()).open, []);
  const paired = await pair({ ticket });
  assert.match(paired.headers['set-cookie']![0]!, /^cindertrack-\d+=[\w-]{43}; .*; Secure$/);
  assert.equal(paired.body.device.name, 'iPhone · Safari');
  assert.equal((await far('/api/devices', { headers: await shows(paired) })).status, 200);
  // A phone whose Tailscale was switched on meanwhile comes for it at the same address.
  assert.deepEqual((await house.ask('/api/pair', { method: 'POST', body: { ticket }, headers: { ...inNetwork, origin: outside } })).body, paired.body);
  // The answer may have been lost on the way: the same page gets the same again, and it is one device.
  const again = await pair({ ticket });
  assert.deepEqual([again.body, again.headers['set-cookie']], [paired.body, paired.headers['set-cookie']]);
  assert.equal(house.store.devices.list().length, 2);
  assert.ok(!JSON.stringify([house.store.settings.get('all', 'knocks'), house.store.devices.list().map(({ tokenHash }) => tokenHash)]).includes(ticket), 'what lets it in is not written down');
});

test('a no, and five minutes without an answer, let nobody in; an answer that comes later is told so', async (t) => {
  const { pair, code, newTicket, asked, answer, house } = await open();
  const [no, late] = [newTicket(), newTicket()];
  await pair({ code: await code(), ticket: no });
  await answer((await asked()).open[0]!.id, false);
  assert.equal((await pair({ ticket: no })).body.error.code, 'refused');
  await pair({ code: await code(), ticket: late });
  const { id, until: end } = (await asked()).open[0]!;
  t.mock.timers.enable({ apis: ['Date'], now: end - 1 });
  assert.ok((await pair({ ticket: late })).body.waits);
  t.mock.timers.setTime(end);
  assert.deepEqual((await asked()).open, []);
  const answered = await answer(id, true);
  assert.deepEqual([answered.status, answered.body.error.code], [409, 'over']);
  assert.equal((await pair({ ticket: late })).body.error.code, 'over');
  assert.equal((await pair({ ticket: newTicket() })).body.error.code, 'over', 'as one that nobody knows');
  assert.equal(house.store.devices.list().length, 1);
});

test('two that ask at once are told apart, one that asks twice is one question, and there are never more than three', async () => {
  const { pair, code, newTicket, asked, answer, house } = await open();
  const tickets = [newTicket(), newTicket(), newTicket()];
  const codes = await Promise.all(tickets.map(code));
  const both = await Promise.all([pair({ code: codes[0]!, ticket: tickets[0]! }), pair({ code: codes[1]!, ticket: tickets[1]! })]);
  const [one, two] = both.map(({ body }) => body.waits.words.split(' ')) as [string[], string[]];
  assert.ok(one[0] !== two[0] && one[1] !== two[1], 'no word of one is a word of the other');
  // The answer was lost, and the page sends the same once more; with another code it is still the same question.
  assert.deepEqual((await pair({ code: codes[0]!, ticket: tickets[0]! })).body, both[0]!.body);
  assert.deepEqual((await pair({ code: codes[2]!, ticket: tickets[0]! })).body, both[0]!.body);
  await pair({ code: codes[2]!, ticket: tickets[2]! });
  assert.equal((await asked()).open.length, 3);
  const [fourth, more] = [newTicket(), await code()];
  assert.equal((await pair({ code: more, ticket: fourth })).body.error.code, 'bad-code');
  // The yes is for the one with these words and no other.
  const mine = (await asked()).open.find(({ words }) => words === two.join(' '))!;
  await answer(mine.id, true);
  assert.ok((await pair({ ticket: tickets[0]! })).body.waits);
  assert.ok((await pair({ ticket: tickets[1]! })).body.device);
  assert.equal(house.store.devices.list().length, 2);
  assert.ok((await pair({ code: more, ticket: fourth })).body.waits, 'the code was not spent');
});

test('of two answers the first holds, and the same one twice is no fault', async () => {
  const { pair, code, newTicket, asked, answer } = await open();
  const ticket = newTicket();
  await pair({ code: await code(), ticket });
  const { id } = (await asked()).open[0]!;
  assert.deepEqual([(await answer(id, false)).status, (await answer(id, false)).status], [200, 200]);
  const other = await answer(id, true);
  assert.deepEqual([other.status, other.body.error.code], [409, 'over']);
  assert.equal((await pair({ ticket })).body.error.code, 'refused');
});

test('ten wrong codes in an hour close the way for new devices for an hour; who is in notices nothing', async (t) => {
  const { pair, code, newTicket, asked, letIn, far, house, answer } = await open();
  const { headers } = await letIn();
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const ticket = newTicket();
  const wrong = () => pair({ code: 'AAAA-AAAA', ticket: newTicket() });
  for (let n = 0; n < 9; n++) assert.equal((await wrong()).body.error.code, 'bad-code');
  // An hour after the first of them it begins anew.
  t.mock.timers.setTime(start + 60 * minute + 1);
  for (let n = 0; n < 9; n++) await wrong();
  assert.equal((await asked()).closedUntil, null);
  const good = await code();
  const tenth = seen(await wrong());
  const now = Date.now();
  assert.equal((await asked()).closedUntil, now + 60 * minute);
  assert.deepEqual(seen(await pair({ code: good, ticket })), tenth, 'the right one is told what a wrong one is');
  assert.deepEqual((await asked()).open, []);
  assert.equal((await house.ask('/api/pair', { method: 'POST', body: { code: good } })).status, 200, 'on the other ways it is good');
  t.mock.timers.setTime(now + 60 * minute - 1);
  assert.equal((await pair({ code: await code(), ticket })).body.error.code, 'bad-code');
  assert.equal((await asked()).closedUntil, now + 60 * minute, 'more of them do not make it longer');
  const near = { ...inNetwork, cookie: headers.cookie };
  assert.equal((await house.ask('/api/devices', { headers: { ...near, 'x-cindertrack-proof': headers['x-cindertrack-proof'] } })).status, 200);
  assert.equal((await far('/api/devices', { headers })).status, 200);
  t.mock.timers.setTime(now + 60 * minute);
  assert.ok((await pair({ code: await code(), ticket })).body.waits);
  assert.equal((await answer((await asked()).open[0]!.id, true)).status, 200);
});

test('whoever is signed out takes the questions of their codes along, and a device that was signed out does not come back by its old question', async () => {
  const { pair, code, newTicket, asked, own, house, far, letIn, answer } = await open();
  const other = await house.pair('Other');
  const its = (await house.ask('/api/codes', { method: 'POST', token: other.token, body: {} })).body.code;
  const tickets = [newTicket(), newTicket()];
  await pair({ code: its, ticket: tickets[0]! });
  await pair({ code: await code(), ticket: tickets[1]! });
  await own(`/api/devices/${other.id}`, { method: 'DELETE' });
  assert.equal((await asked()).open.length, 1);
  assert.equal((await pair({ ticket: tickets[0]! })).body.error.code, 'over');
  // A yes that nobody has come for yet is one of the others too.
  await answer((await asked()).open[0]!.id, true);
  await own('/api/devices', { method: 'DELETE' });
  assert.equal((await pair({ ticket: tickets[1]! })).body.error.code, 'over');

  const { ticket, id, headers } = await letIn();
  await own(`/api/devices/${id}`, { method: 'DELETE' });
  assert.equal((await far('/api/devices', { headers })).status, 401);
  assert.equal((await pair({ ticket })).body.error.code, 'over');
});

test('the place of the programs is none for a page that is in, from outside as from near', async (t) => {
  const { far, house, letIn } = await open({ more: (store) => ({ routes: [{ method: 'GET', path: '/api/v1/goals', for: 'key', run: ({ key }) => ({ body: key!.id }) }], programs: createKeys({ store, clock: systemClock }) }) });
  const { headers } = await letIn();
  const said = t.mock.method(console, 'error', () => {});
  const asked = [await far('/api/v1/goals', { headers }), await house.ask('/api/v1/goals', { headers: { ...inNetwork, ...headers } })];
  assert.deepEqual(asked.map(({ status }) => status), [401, 401]);
  assert.equal(said.mock.callCount(), 0);
});

test('a crowd of strangers at the door keeps nobody out who is in', async () => {
  const { house, far, letIn, line } = await open();
  const { headers } = await letIn();
  let count = 0;
  house.http.on('request', () => count++);
  const held = Array.from({ length: 100 }, () => {
    const half = request({ port: house.port, host: '127.0.0.1', agent: false, path: '/api/pair', method: 'POST', headers: { ...marked, origin: outside, 'content-length': 99 } });
    half.on('error', () => {});
    half.write('{');
    return half;
  });
  await until(() => count === held.length);
  await assert.rejects(far('/'), 'one more is turned away');
  assert.match((await line('/live', {})).said, /hang up/);
  assert.equal((await far('/api/devices', { headers })).status, 200);
  assert.equal((await line('/live', headers, { type: 'hello', token: '', visible: false })).said, 'lists');
  assert.equal((await house.ask('/', { headers: inNetwork })).status, 200);
  held[0]!.destroy();
  let isIn = false;
  await until(() => { void far('/').then(() => (isIn = true), () => {}); return isIn; }, 'there is room again');
  for (const half of held) half.destroy();
});

test('what somebody sends himself makes nothing looser', async () => {
  const { house, far, token } = await open();
  // Funnel lays its own over them; one that forgot one of the two would still be seen by the other.
  const made: Record<string, string>[] = [
    { ...marked, 'x-forwarded-for': '100.101.2.3' }, { ...marked, 'x-forwarded-for': '127.0.0.1' }, { ...marked, 'tailscale-user-login': 'me@example.com' }, { ...marked, host: `localhost:${house.port}` }, { ...marked, host: `127.0.0.1:${house.port}` },
    { host: name, 'x-forwarded-for': '203.0.113.7' }, { host: `localhost:${house.port}`, 'x-forwarded-for': '203.0.113.7' }, { host: name, 'x-forwarded-for': '100.101.2.3, 203.0.113.7' }, { host: name, 'x-forwarded-for': '' }, { host: name }, { host: `${name}:443` },
    { host: name, 'x-forwarded-for': 'unknown' },
  ];
  for (const headers of made) {
    assert.equal((await house.ask('/health', { headers })).body.ok, undefined, JSON.stringify(headers));
    assert.equal((await house.ask('/api/devices', { headers, token })).status, 401, JSON.stringify(headers));
  }
  // From the network and this computer it is as ever, and there the mark only takes something away.
  assert.equal((await house.ask('/health', { headers: inNetwork })).body.ok, true);
  assert.equal((await house.ask('/api/devices', { headers: inNetwork, token })).status, 200);
  assert.equal((await house.ask('/health', { headers: { ...inNetwork, 'tailscale-funnel-request': '?0' } })).body.ok, undefined);
  assert.equal((await house.ask('/health', { headers: { 'tailscale-funnel-request': '?1' } })).body.ok, undefined);
  assert.equal((await far('/api/pair', { method: 'POST', body: { code: house.door.linkIn(), name: 'A program' }, headers: { origin: '' } })).status, 401, 'no program gets in with a code');
});

test('over Wi-Fi the mark gets nobody a question, which a typed code would not get there', () => {
  const gate = createGate({ devices: null!, addresses: () => [outside], wifi: () => 'http://192.168.1.5:3010', phone: () => ({ address: outside, isOpen: true }), secret: 's', cookie: 'c' });
  const over = (headers: object) => gate.letNear({ method: 'POST', url: '/api/pair', headers: { host: '192.168.1.5:3010', origin: 'http://192.168.1.5:3010', ...headers }, socket: { localAddress: '192.168.1.5' } } as never);
  assert.equal(over({}).isOverheard, true);
  assert.throws(() => over({ 'tailscale-funnel-request': '?1' }), { code: 'signed-out' });
});

test('a code that is still on its way when the address is closed asks nobody any more', async () => {
  const { house, own, code, newTicket, asked } = await open();
  const body = JSON.stringify({ code: await code(), ticket: newTicket() });
  const half = request({ port: house.port, host: '127.0.0.1', path: '/api/pair', method: 'POST', headers: { ...marked, origin: outside, 'content-type': 'application/json', 'content-length': body.length } });
  half.on('error', () => {});
  const reached = once(house.http, 'request');
  half.write(body.slice(0, 9));
  const [, response] = await reached;
  // As it is between the press and the moment its line is cut.
  response.destroy = () => response;
  await own('/api/reach', { method: 'POST', body: { on: true } });
  half.end(body.slice(9));
  await once(half, 'response');
  assert.deepEqual((await asked()).open, []);
});

test('from outside a sign-in without a key of its own is none, and gets none', async () => {
  const { house, far, letIn } = await open();
  const { id, headers: { cookie } } = await letIn();
  house.store.devices.change(id, { pageKey: null });
  assert.equal((await far('/api/devices', { headers: { cookie } })).status, 401);
  assert.equal((await far('/api/door', { method: 'POST', headers: { cookie } })).body.key, undefined);
});

test('a line from outside is for who is signed in: anybody else hears that they are not, whatever they say', async () => {
  const { line, letIn, token } = await open({ more: () => ({ routes: [], lines: { '/live/side': (socket) => socket.send('{"type":"side"}') } }) });
  const hello = { type: 'hello', token, visible: false };
  assert.equal((await line('/live', {})).said, 'signed-out', 'before a word is said');
  assert.equal((await line('/live', {}, hello)).said, 'signed-out');
  for (const where of ['/shells', '/live/side', '/live/nothing', '/nothing']) assert.match((await line(where, {}, hello)).said, /401/, where);
  assert.match((await line('/live', { authorization: `Bearer ${token}` }, hello)).said, /401/);
  assert.match((await line('/live', { origin: 'https://evil.example' }, hello)).said, /401/);
  const { headers } = await letIn();
  assert.equal((await line('/live', headers, { ...hello, token: '' })).said, 'lists');
  assert.equal((await line('/shells', headers, { type: 'join', after: null, led: false, token: '' })).said, 'shells');
  assert.equal((await line('/live/side', headers)).said, 'side');
});

test('closed, it is closed at once: lines that Tailscale leaves open are cut, and nobody comes in any more, not even the page', async () => {
  const { line, letIn, own, far, tailscale, house, pair, code, newTicket, asked } = await open();
  const { headers } = await letIn();
  const { socket, said } = await line('/live', headers, { type: 'hello', token: '', visible: false });
  assert.equal(said, 'lists');
  const waits = newTicket();
  await pair({ code: await code(), ticket: waits });
  const closed = once(socket, 'close');
  const { body } = await own('/api/reach', { method: 'POST', body: { on: true, way: 'network' } });
  assert.deepEqual([body.state, body.way, body.isOpen, body.funnel], ['on', 'network', false, false]);
  await closed;
  assert.equal(tailscale.calls.at(-1), `serve --bg --https=443 http://127.0.0.1:${house.port}`);
  assert.deepEqual((await asked()).open, [], 'who waits there waits for nothing');
  for (const where of ['/', '/api/devices']) assert.equal((await far(where, { headers })).status, 401, where);
  assert.match((await line('/live', headers)).said, /401/);
  // The sign-in itself goes on, in the person's own network.
  assert.equal((await house.ask('/api/devices', { headers: { ...inNetwork, ...headers } })).status, 200);
});

test('whoever closes it from outside hears that it is closed, and nothing else gets out any more', async () => {
  for (const body of [{ on: true, way: 'network' }, { on: false }]) {
    const { far, letIn, line, house } = await open();
    const { headers } = await letIn();
    const { socket } = await line('/live', headers, { type: 'hello', token: '', visible: false });
    const cut = once(socket, 'close');
    const { status, body: said } = await far('/api/reach', { method: 'POST', headers, body });
    assert.deepEqual([status, said.way, said.isOpen], [200, 'network', false]);
    await cut;
    assert.equal((await far('/api/devices', { headers })).status, 401);
    assert.equal((await house.ask('/api/devices', { headers: { ...inNetwork, ...headers } })).status, body.on ? 200 : 403, 'the sign-in goes on where the address does');
  }
});

test('a Funnel that somebody opened by hand lets nobody in until the person keeps it so', async () => {
  const { own, far, tailscale } = await open();
  await own('/api/reach', { method: 'POST', body: { on: true, way: 'network' } });
  tailscale.ways!.isOpen = true;
  const { body } = await own('/api/reach');
  assert.deepEqual([body.state, body.way, body.isOpen, body.funnel], ['on', 'network', true, true]);
  assert.equal((await far('/')).status, 401);
  assert.equal((await own('/api/reach', { method: 'POST', body: { on: true, way: 'anywhere' } })).body.funnel, false);
  assert.equal((await far('/')).status, 200);
});

test('the code of the app on the Home Screen is worth a question, as every other', async () => {
  const { letIn, far, pair, newTicket, asked, house } = await open();
  const { headers } = await letIn();
  // What `web/start/home-screen.ts` asks for in Safari and leaves in a cookie for the app.
  const left = (await far('/api/codes', { method: 'POST', headers })).body;
  assert.ok(left.link.startsWith(`${outside}/#in=`));
  assert.ok((await pair({ code: left.code, ticket: newTicket() })).body.waits);
  assert.equal(house.store.devices.list().length, 2);
  const { open: [knock] } = await asked();
  // Whoever is in on the same phone may say yes, there and then.
  assert.equal((await far('/api/knocks', { headers })).body.open[0].id, knock!.id);
  assert.equal((await far(`/api/knocks/${knock!.id}`, { method: 'POST', headers, body: { isLetIn: true } })).status, 200);
});

test('the page of whoever is in hears of a question at once', async () => {
  const { house, token, pair, code, newTicket } = await open();
  const reader = house.connect(token, 'c');
  await until(() => reader.of('lists').length > 0);
  await pair({ code: await code(), ticket: newTicket() });
  await until(() => reader.of('changed').some(({ topics }) => topics.includes('knocks')));
});
