import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import type { GoalLine } from '../../../protocol/goals.ts';
import type { Asked } from '../../http.ts';
import type { Device } from '../../live/ports.ts';
import { portsOf } from '../../live/from-store.ts';
import { openStore } from '../../store/open.ts';
import { createWebhooks, type WebhookPorts } from '../webhooks.ts';

const minute = 60_000;

/** A core's webhooks over a real store, a clock that is turned by hand, and a server that notes what it is told. */
async function setUp(t: TestContext, more: Partial<WebhookPorts> = {}) {
  const got: { path: string; headers: Record<string, unknown>; body: string }[] = [];
  let code = 200;
  const server = createServer((request, answer) => {
    const pieces: Buffer[] = [];
    request.on('data', (piece) => pieces.push(piece)).on('end', () => {
      got.push({ path: request.url!, headers: request.headers, body: String(Buffer.concat(pieces)) });
      answer.writeHead(code, code === 302 ? { location: '/elsewhere' } : {}).end('nobody reads this');
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const store = openStore('');
  t.after(() => store.close());
  const goals = new Map<string, GoalLine>();
  const ports = portsOf(store, { act: async () => {}, goalLines: (ids) => [...goals.values()].filter((goal) => !ids || ids.includes(goal.id)) });
  store.projects.add({ id: 'p', name: 'P', path: '/p', missing: false });
  store.chats.add({ id: 'c', projectId: 'p', title: 'Mend it', adapter: 'scripted', folder: '/p', createdAt: 1, parentChatId: null, options: { model: null, effort: null, permission: 'ask', fast: false } });
  let time = Date.now();
  const alarms = new Set<{ at: number; work: () => void }>();
  const clock = { now: () => time, at(at: number, work: () => void) { const one = { at, work }; alarms.add(one); return () => void alarms.delete(one); } };
  const open = () => createWebhooks({ ports, seal: store.seal, clock, ...more });
  let hooks = open();
  t.after(() => hooks.close());
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    for (const route of hooks.routes) {
      const names = route.path.split('/');
      const given = path.split('/');
      if (route.method !== method || names.length !== given.length || !names.every((name, at) => name.startsWith(':') || name === given[at])) continue;
      const params = Object.fromEntries(names.flatMap((name, at) => (name.startsWith(':') ? [[name.slice(1), given[at]!]] : [])));
      return (await route.run({ params, body, query: new URLSearchParams() } as unknown as Asked, {} as Device)).body;
    }
    throw new Error(`no route ${path}`);
  };
  let seq = 0;
  const sent = async () => (await call('GET', '/api/webhooks')).sent;
  return {
    got, store, goals, call, sent,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook?a=1`,
    answers: (next: number) => void (code = next),
    tell: (...events: AgentEvent[]) => store.foldEvents('c', 0, events.map((event) => ({ seq: ++seq, at: time, event }))),
    restart() {
      hooks.close();
      alarms.clear();
      hooks = open();
    },
    /** Lets time pass, and waits until each call that went out meanwhile is written down. */
    async pass(by: number) {
      for (const end = time + by; ; ) {
        const next = [...alarms].sort((a, b) => a.at - b.at)[0];
        if (!next || next.at > end) return void (time = end);
        alarms.delete(next);
        time = Math.max(time, next.at);
        const before = JSON.stringify(await sent());
        const waits = (await sent()).filter(({ state, next: due }: any) => state === 'waiting' && due <= time).length;
        next.work();
        while (waits > 0 && JSON.stringify(await sent()) === before) await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
  };
}
const turn = (how: 'done' | 'failed' = 'done'): AgentEvent[] => [{ type: 'turn-began', turnId: 't' }, { type: 'words', itemId: 'w', who: 'agent', full: 'It is the secret plan' }, { type: 'turn-over', turnId: 't', how, ...(how === 'failed' && { error: { code: 'x', text: 'secret trouble' } }) }];

test('a call tells what happened and never what was said, signed over its time and body; with words only when that is switched on', async (t) => {
  const w = await setUp(t);
  const { hook, key } = await w.call('POST', '/api/webhooks', { id: null, address: w.address, events: ['needs-you', 'done'], words: false, on: true });
  w.tell(...turn());
  await w.pass(minute);
  assert.equal(w.got.length, 1);
  const [first] = w.got;
  assert.deepEqual([JSON.parse(first!.body).event, JSON.parse(first!.body).chat, JSON.parse(first!.body).path, first!.path], ['done', 'c', '/chat/c', '/hook?a=1']);
  assert.doesNotMatch(first!.body, /secret|Mend/);
  const { 'cindertrack-time': at, 'cindertrack-number': number, 'cindertrack-signature': signature } = first!.headers;
  assert.equal(signature, `sha256=${createHmac('sha256', key).update(`${at}.${number}.${first!.body}`).digest('hex')}`);
  assert.doesNotMatch(JSON.stringify(w.store.settings.get('all', 'webhooks')), new RegExp(key), 'the key stands sealed');

  await w.call('POST', '/api/webhooks', { ...hook, words: true, events: ['needs-you'] });
  w.tell(...turn('failed'), { type: 'turn-began', turnId: 't2' }, { type: 'ask', askId: 'a', ask: { kind: 'permission', act: { kind: 'run', command: 'rm secret' }, fields: [], choices: [] } });
  await w.pass(minute);
  assert.equal(w.got.length, 2, 'a failure was not asked for');
  assert.deepEqual([JSON.parse(w.got[1]!.body).event, JSON.parse(w.got[1]!.body).asks, JSON.parse(w.got[1]!.body).title, JSON.parse(w.got[1]!.body).words], ['needs-you', 'run', 'Mend it', 'It is the secret plan']);
  assert.doesNotMatch(w.got[1]!.body, /rm /, 'the command is not told even then');
});

test('a call that fails is tried again with longer and longer rests, also by the next core, and given up; a refusal is final', async (t) => {
  const w = await setUp(t);
  const { hook } = await w.call('POST', '/api/webhooks', { id: null, address: w.address, events: ['done'], words: false, on: true });
  w.answers(503);
  w.tell(...turn());
  await w.pass(2 * minute);
  assert.deepEqual([w.got.length, (await w.sent())[0].state, (await w.sent())[0].code], [2, 'waiting', 503]);
  w.restart();
  await w.pass(5 * minute);
  assert.equal(w.got.length, 3);
  assert.equal(new Set(w.got.map(({ headers }) => headers['cindertrack-number'])).size, 1, 'the same call each time');
  await w.pass(24 * 60 * minute);
  assert.deepEqual([w.got.length, (await w.sent())[0].state, (await w.sent())[0].next], [6, 'failed', null]);
  w.answers(200);
  await w.call('POST', `/api/webhooks/sent/${(await w.sent())[0].id}/again`);
  assert.equal((await w.sent())[0].state, 'sent');

  w.answers(302);
  await w.call('POST', `/api/webhooks/${hook.id}/try`);
  assert.deepEqual([(await w.sent())[0].event, (await w.sent())[0].state, (await w.sent())[0].code, w.got.at(-1)!.path], ['try', 'failed', 302, '/hook?a=1'], 'nobody is followed elsewhere');
  w.answers(410);
  w.tell({ type: 'turn-began', turnId: 'u' }, { type: 'turn-over', turnId: 'u', how: 'done' });
  await w.pass(minute);
  assert.deepEqual([(await w.sent())[0].state, (await w.sent())[0].tries], ['failed', 1]);
  await w.call('DELETE', `/api/webhooks/${hook.id}`);
  assert.deepEqual(await w.call('GET', '/api/webhooks'), { hooks: [], sent: [] });
});

test('a name that leads inside is not called, also when it does so only later; an inner address has to be typed as one, and is nothing for a guest', async (t) => {
  let leads = ['93.184.216.34'];
  const resolve = async () => leads;
  const wish = { id: null, events: ['done'], words: false, on: true };
  const w = await setUp(t, { resolve });
  const add = (address: string) => w.call('POST', '/api/webhooks', { ...wish, address });
  for (const open of ['example.com', '93.184.216.34', '[2606:2800:21f:cb07:6820:80da:af6b:8b2c]', '[::ffff:93.184.216.34]']) await assert.rejects(add(`http://${open}/x`), { code: 'bad-address' }, open);
  for (const address of ['ftp://example.com', 'https://a:b@example.com', 'example.com']) await assert.rejects(add(address), { code: 'bad-address' }, address);
  const { hook } = await add('https://example.com/x');
  for (const inner of ['127.0.0.1', '10.0.0.4', '169.254.169.254', '::1', '::ffff:127.0.0.1', '0.0.0.0', 'fd00::1']) {
    leads = ['93.184.216.34', inner];
    await assert.rejects(add('https://example.com/y'), { code: 'inside' }, inner);
  }
  await w.call('POST', `/api/webhooks/${hook.id}/try`);
  assert.match((await w.sent())[0].why, /leads to this computer/);
  leads = [];
  await assert.rejects(add('https://nowhere.example'), { code: 'no-address' });

  const guest = await setUp(t, { isGuest: true });
  await assert.rejects(guest.call('POST', '/api/webhooks', { ...wish, address: guest.address }), { code: 'inside' });
  assert.equal(guest.got.length, 0);
});
