import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { openHouse, until, type House } from '../../tests/house.ts';

const houses: House[] = [];
afterEach(() => houses.splice(0).forEach((house) => house.close()));

async function open(answer = () => new Response(null, { status: 201 })) {
  const posted: string[] = [];
  const house = await openHouse({ post: async (address) => (posted.push(address), answer()) });
  houses.push(house);
  const push = async (token: string) => (await house.ask('/api/push', { token })).body;
  const turnOn = (token: string, body: object) => house.ask('/api/push', { method: 'POST', token, body });
  return { house, posted, push, turnOn };
}
const subscription = (name: string) => ({
  endpoint: `https://push.example/${name}`,
  keys: { p256dh: createECDH('prime256v1').generateKeys('base64url'), auth: randomBytes(16).toString('base64url') },
});

test('each device is turned on and off for itself, and a first ring comes at once and only once', async () => {
  const { house, posted, push, turnOn } = await open();
  const [phone, laptop] = [await house.pair('Phone'), await house.pair('Laptop')];
  assert.equal((await push(phone.token)).on, false);
  assert.match((await push(phone.token)).key, /^[\w-]{87}$/);

  const mine = subscription('phone');
  assert.deepEqual((await turnOn(phone.token, mine)).body, { error: null });
  await turnOn(laptop.token, subscription('laptop'));
  // The page says so again at every start.
  await turnOn(phone.token, mine);
  assert.deepEqual(posted, ['https://push.example/phone', 'https://push.example/laptop']);
  assert.deepEqual([(await push(phone.token)).on, (await push(laptop.token)).on], [true, true]);
  const devices = (await house.ask('/api/devices', { token: phone.token })).body;
  assert.deepEqual(devices.map((device: { rings: boolean }) => device.rings), [true, true]);

  await house.ask('/api/push', { method: 'DELETE', token: phone.token });
  assert.deepEqual([(await push(phone.token)).on, (await push(laptop.token)).on], [false, true]);
  await house.ask(`/api/devices/${laptop.id}`, { method: 'DELETE', token: phone.token });
  assert.deepEqual(house.ports.subscriptions.list(), [], 'its rings end with the device');
});

test('a new address takes the place of the old one; the same address belongs to who claimed it last', async () => {
  const { house, turnOn } = await open();
  const [first, second] = [await house.pair(), await house.pair()];
  await turnOn(first.token, subscription('old'));
  await turnOn(first.token, subscription('new'));
  assert.deepEqual(house.ports.subscriptions.list().map(({ endpoint }) => endpoint), ['https://push.example/new']);
  await turnOn(second.token, subscription('new'));
  assert.deepEqual(house.ports.subscriptions.list().map(({ deviceId }) => deviceId), [second.id]);
});

test('an address that is none is refused', async () => {
  const { house, turnOn, posted } = await open();
  const { token } = await house.pair();
  const good = subscription('a');
  const { p256dh, auth } = good.keys;
  for (const bad of [{ endpoint: 'http://push.example/a' }, { endpoint: 'x' }, { endpoint: undefined }, ...['192.168.1.1', '[::1]', '2130706433', 'localhost', 'router', 'nas.local', 'mac.tail1234.ts.net'].map((host) => ({ endpoint: `https://${host}/a` })), { keys: { p256dh: 'short', auth } }, { keys: { p256dh, auth: 'short' } }])
    assert.equal((await turnOn(token, { ...good, ...bad })).status, 400, JSON.stringify(bad));
  assert.deepEqual(posted, []);
});

test('"try it" rings this device alone and says what went wrong', async (t) => {
  t.mock.method(console, 'error', () => {});
  let status = 201;
  const { house, posted, turnOn } = await open(() => new Response('BadJwtToken', { status }));
  const [phone, laptop] = [await house.pair(), await house.pair()];
  await turnOn(phone.token, subscription('phone'));
  await turnOn(laptop.token, subscription('laptop'));
  posted.length = 0;
  const tryIt = async (token: string) => (await house.ask('/api/push/try', { method: 'POST', token })).body;
  assert.deepEqual(await tryIt(phone.token), { error: null });
  assert.deepEqual(posted, ['https://push.example/phone']);
  status = 403;
  assert.match((await tryIt(phone.token)).error, /push\.example answered 403: BadJwtToken/);
  await house.ask('/api/push', { method: 'DELETE', token: phone.token });
  assert.match((await tryIt(phone.token)).error, /not on/);
});

test('the text, the language and "ring when done" are kept', async () => {
  const { house, push } = await open();
  house.addChat('c');
  const { token } = await house.pair();
  const post = (where: string, body: object) => house.ask(where, { method: 'POST', token, body });
  house.store.settings.set('all', 'push-manner', { hidden: true, language: 'vi' });
  await post('/api/push/when-done', { chatId: 'c', on: true });
  const { hidden, language, whenDone } = await push(token);
  assert.deepEqual([hidden, language, whenDone], [true, 'vi', ['c']]);
  await post('/api/push/when-done', { chatId: 'c', on: false });
  assert.deepEqual((await push(token)).whenDone, []);
  await post('/api/push/when-done', { chatId: 'c', on: true, always: true });
  assert.deepEqual([(await push(token)).whenDone, (await push(token)).alwaysDone], [['c'], ['c']]);
  await post('/api/push/when-done', { chatId: 'c', on: false });
  assert.equal((await post('/api/push/when-done', { chatId: 'none', on: true })).status, 404);
});

test('from the store to the phone: a question rings while nobody is at a screen, and not while its chat is open', async (t) => {
  const { house, posted, turnOn } = await open();
  house.addChat('c');
  const { token } = await house.pair();
  await turnOn(token, subscription('phone'));
  posted.length = 0;
  const question = (askId: string) => ({ type: 'ask' as const, askId, ask: { kind: 'question' as const, questions: [] } });

  const page = house.connect(token, 'c');
  await until(() => page.frames.length > 0);
  page.send({ type: 'visible', visible: true, chatId: 'c' });
  await until(() => house.door.live.screens()[0]?.chatId === 'c');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  house.tell('c', question('1'));
  t.mock.timers.tick(2_000);
  t.mock.timers.tick(20_000);
  assert.deepEqual(posted, []);

  page.socket.terminate();
  await until(() => house.door.live.screens().length === 0);
  t.mock.timers.tick(20_000);
  await until(() => posted.length === 1);
});
