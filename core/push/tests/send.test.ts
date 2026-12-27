import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import type { PushSubscription } from '../../live/ports.ts';
import { until } from '../../tests/house.ts';
import { keysIn } from '../keys.ts';
import { createSender, payloadOf, type Post } from '../send.ts';
import type { Ring } from '../words.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-push-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const keys = keysIn(folder);

const ring = (more: Partial<Ring> = {}): Ring => ({ version: 1, title: 'A chat', body: 'Asks you something', tag: 'asks-c', chatId: 'c', goalId: null, badge: 1, ...more });

function browser(name: string): PushSubscription {
  const pair = createECDH('prime256v1');
  return { endpoint: `https://push.example/${name}`, keys: { p256dh: pair.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') } };
}

/** `answers` by the name of the browser; whoever is not named gets 201. */
function setUp(names: string[], answers: Record<string, (() => Response | Promise<Response>)[]> = {}) {
  let list = names.map((name) => ({ ...browser(name), deviceId: name }));
  const posts: { to: string; headers: Headers; body: Buffer }[] = [];
  const post: Post = async (address, init) => {
    const to = address.split('/').at(-1)!;
    posts.push({ to, headers: new Headers(init.headers), body: Buffer.from(init.body as Uint8Array) });
    assert.ok(init.signal, 'every post has a time limit');
    return (await answers[to]?.shift()?.()) ?? new Response(null, { status: 201 });
  };
  const subscriptions = { list: () => list, remove: (endpoint: string) => (list = list.filter((one) => one.endpoint !== endpoint)).length > 0 };
  return { posts, left: () => list.map(({ deviceId }) => deviceId), sender: createSender({ keys, subscriptions, post }) };
}
const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});

test('the key pair is made once, for good, and only the owner can read it; a broken file is not replaced', () => {
  assert.deepEqual(keysIn(folder), keys);
  assert.equal(statSync(path.join(folder, 'push-keys.json')).mode & 0o777, 0o600);
  const other = mkdtempSync(path.join(folder, 'other-'));
  writeFileSync(path.join(other, 'push-keys.json'), '{');
  assert.throws(() => keysIn(other), /push-keys\.json/);
});

test('a ring is encrypted, signed by a contact that exists, and says how long and how urgent', async () => {
  const { sender, posts } = setUp(['a', 'b']);
  assert.deepEqual(await sender.send(ring(), { urgent: true }), [{ deviceId: 'a', error: null }, { deviceId: 'b', error: null }]);
  assert.deepEqual(posts.map(({ to }) => to), ['a', 'b']);
  const [{ headers, body }] = posts as [(typeof posts)[number]];
  assert.ok(!body.includes('Asks you'));
  assert.deepEqual([headers.get('ttl'), headers.get('urgency'), headers.get('content-encoding')], [String(24 * 60 * 60), 'high', 'aes128gcm']);
  assert.match(headers.get('topic')!, /^[\w-]{1,32}$/);
  const claims = JSON.parse(Buffer.from(headers.get('authorization')!.match(/t=[^.]+\.([^.]+)/)![1]!, 'base64url').toString());
  assert.match(claims.sub, /^https:\/\/[\w.]+\.\w+\//);
  assert.equal(claims.aud, 'https://push.example');
});

test('the same tag has the same topic, another tag another one; a long ring stays under 3,000 bytes', async () => {
  const { sender, posts } = setUp(['a']);
  for (const tag of ['asks-c', 'asks-c', `end-${'x'.repeat(200)}`]) await sender.send(ring({ tag, title: '📱'.repeat(80), body: '€'.repeat(140) }), { urgent: false });
  const topics = posts.map(({ headers }) => headers.get('topic'));
  assert.equal(topics[0], topics[1]);
  assert.notEqual(topics[1], topics[2]);
  assert.ok(posts.every(({ body }) => body.length < 3000));
});

test('404 and 410 take the address away; every other error leaves it', async (t) => {
  quiet(t);
  const say = (status: number) => () => new Response('no', { status });
  const { sender, left } = setUp(['gone', 'unknown', 'refused', 'big'], { gone: [say(410)], unknown: [say(404)], refused: [say(403)], big: [say(413)] });
  await sender.send(ring(), { urgent: true });
  assert.deepEqual(left(), ['refused', 'big']);
});

test('a busy service or no network is tried once more, as long as the matter stands', async (t) => {
  const said = quiet(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const busy = (retryAfter?: string) => () => new Response('busy', { status: 429, headers: retryAfter ? { 'retry-after': retryAfter } : {} });
  const noNetwork = () => { throw new TypeError('fetch failed'); };
  const { sender, posts, left } = setUp(['a', 'b', 'c'], { a: [busy('60'), busy('60')], b: [noNetwork] });
  const sent = sender.send(ring(), { urgent: true });
  await until(() => posts.length === 3);
  const tried = (name: string) => posts.filter(({ to }) => to === name).length;
  // The answers are read after the posts were made; a tick before that would find no timer.
  await until(() => (t.mock.timers.tick(1_000), tried('b') === 2));
  assert.equal(tried('a'), 1, 'it said to wait for 60 seconds');
  t.mock.timers.tick(60_000);
  const results = await sent;
  assert.deepEqual([tried('a'), tried('c')], [2, 1]);
  assert.deepEqual(results.map(({ error }) => error === null), [false, true, true]);
  assert.deepEqual(left(), ['a', 'b', 'c']);
  assert.ok(said.mock.callCount() >= 1);

  const settled = setUp(['a'], { a: [busy()] });
  const second = settled.sender.send(ring(), { urgent: true, stands: () => false });
  await until(() => settled.posts.length === 1);
  t.mock.timers.tick(60_000);
  let over = false;
  void second.then(() => (over = true));
  await until(() => (t.mock.timers.tick(60_000), over));
  assert.equal(settled.posts.length, 1);
});

test('one that hangs holds up no other; for one device the order stays', async (t) => {
  quiet(t);
  const gate = Promise.withResolvers<Response>();
  const { sender, posts } = setUp(['slow', 'quick'], { slow: [() => gate.promise] });
  const first = sender.send(ring({ tag: '1' }), { urgent: true });
  const second = sender.send(ring({ tag: '2' }), { urgent: true });
  await until(() => posts.filter(({ to }) => to === 'quick').length === 2);
  assert.equal(posts.filter(({ to }) => to === 'slow').length, 1);
  gate.resolve(new Response(null, { status: 201 }));
  await Promise.all([first, second]);
  assert.equal(posts.filter(({ to }) => to === 'slow').length, 2);
});

test('a failure is written down with the service and its words, never with the address or a key', async (t) => {
  const said = quiet(t);
  const { sender } = setUp(['secret-address'], { 'secret-address': [() => new Response('{"reason":\u0007"BadJwtToken"} https://push.example/secret-address', { status: 403 })] });
  const [result] = await sender.send(ring(), { urgent: true });
  const text = said.mock.calls.map(({ arguments: words }) => words.join(' ')).join('\n');
  assert.match(text, /push\.example.*403.*BadJwtToken/);
  assert.match(result!.error!, /403/);
  assert.ok(!text.includes('secret-address') && !text.includes('\u0007'));
});

test('a device that is taken off while its ring waits gets none', async () => {
  const gate = Promise.withResolvers<Response>();
  const { sender, posts, left } = setUp(['a'], { a: [() => gate.promise] });
  const first = sender.send(ring({ tag: '1' }), { urgent: true });
  const second = sender.send(ring({ tag: '2' }), { urgent: true });
  await until(() => posts.length === 1);
  gate.resolve(new Response(null, { status: 410 }));
  await Promise.all([first, second]);
  assert.deepEqual([posts.length, left()], [1, []]);
});

test('beside the fields of an older worker stands the form that needs none, with a whole address; too much is left out, never cut', () => {
  const about = { itemId: 'i', kind: 'ask', body: { text: 'x'.repeat(200) } } as unknown as Ring['about'];
  const sent = JSON.parse(payloadOf(ring({ about }), 'https://mac.example.ts.net'));
  assert.deepEqual([sent.version, sent.title, sent.chatId, sent.badge, sent.about], [1, 'A chat', 'c', 1, about]);
  assert.deepEqual([sent.web_push, sent.notification], [8030, { title: 'A chat', body: 'Asks you something', navigate: 'https://mac.example.ts.net/chat/c', app_badge: '1', mutable: true }]);
  assert.equal(JSON.parse(payloadOf(ring({ goalId: 'g' }), 'https://m')).notification.navigate, 'https://m/goal/g');
  assert.equal('web_push' in JSON.parse(payloadOf(ring(), undefined)), false, 'a device of before has said no address');
  const large = payloadOf(ring({ body: '€'.repeat(140), about: { body: '€'.repeat(2000) } as unknown as Ring['about'] }), 'https://m');
  assert.ok(Buffer.byteLength(large) <= 3900);
  assert.equal('about' in JSON.parse(large), false);
});
