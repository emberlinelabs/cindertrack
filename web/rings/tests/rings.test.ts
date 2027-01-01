import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { addressOf } from '../../frame/place.ts';
import { goalLine } from '../../goals/tests/help.ts';
import { hmac } from '../../live/hmac.ts';
import { chatLine } from '../../live/tests/help.ts';
import { ringsHere, stillStands, turnRingsOn } from '../rings.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test('where rings cannot be it is said why, before anybody presses', async () => {
  const phone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)', platform: 'iPhone', maxTouchPoints: 5 };
  vi.stubGlobal('isSecureContext', false);
  expect(await ringsHere()).toBe('https');
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('navigator', phone);
  expect(await ringsHere()).toBe('home');
  vi.stubGlobal('navigator', { userAgent: 'Firefox', platform: 'Linux', maxTouchPoints: 0 });
  expect(await ringsHere()).toBe('impossible');
  vi.stubGlobal('navigator', { ...phone, serviceWorker: {} });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'denied' });
  expect(await ringsHere()).toBe('refused');
});

test('turned on: asked from the press, the old address given up, the new one told; a "no" changes nothing', async () => {
  const done: string[] = [];
  let answer = 'default';
  const pushManager = {
    getSubscription: async () => ({ unsubscribe: async () => void done.push('gave the old one up') }),
    subscribe: async ({ applicationServerKey }: { applicationServerKey: string }) => (done.push(`subscribed with ${applicationServerKey}`), { toJSON: () => ({ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } }) }),
  };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { serviceWorker: { register: async () => {}, ready: Promise.resolve({ pushManager }) } });
  vi.stubGlobal('Notification', { requestPermission: async () => (done.push('asked'), answer) });
  vi.stubGlobal('fetch', async (_: string, { method = 'GET', body }: RequestInit = {}) => {
    if (method === 'POST') done.push(`told ${JSON.parse(String(body)).endpoint}`);
    return Response.json(method === 'POST' ? { error: null } : { key: 'KEY', on: false });
  });
  expect(await turnRingsOn()).toBe(null);
  expect(done).toEqual(['asked']);
  answer = 'granted';
  expect(await turnRingsOn()).toBe(null);
  expect(done.slice(1)).toEqual(['asked', 'gave the old one up', 'subscribed with KEY', 'told https://push.example/1']);
});

test('a ring stands as long as what it is about waits for somebody', () => {
  const chats = { asks: chatLine('asks', { state: 'asking' }), read: chatLine('read'), asleep: chatLine('asleep', { unread: true, sleepsUntil: Date.now() + 1e6 }) };
  const goals = { ready: goalLine('ready', { state: 'ready' }), done: goalLine('done', { state: 'done' }) };
  const stands = (chatId: string | null, goalId: string | null) => stillStands({ chatId, goalId }, (id) => chats[id as keyof typeof chats], (id) => goals[id as keyof typeof goals]);
  expect([stands('asks', null), stands('read', null), stands('asleep', null), stands('gone', null), stands('asks', 'ready'), stands('asks', 'done'), stands(null, null)]).toEqual([true, false, false, false, true, false, true]);
});

type Act = (event: object) => void;
/** The worker with a world of the test around it. */
async function startWorker() {
  const acts: Record<string, Act> = {};
  const seen = { shown: [] as unknown[][], badge: null as number | null, opened: [] as string[], told: [] as { address: string }[], focused: 0, laid: null as string | null, sent: [] as unknown[] };
  let windows: object[] = [];
  vi.stubGlobal('self', {
    addEventListener: (type: string, act: Act) => (acts[type] = act),
    registration: { showNotification: async (...ring: unknown[]) => void seen.shown.push(ring), pushManager: { subscribe: async () => ({ toJSON: () => ({ endpoint: 'https://push.example/2', keys: {} }) }) } },
    clients: { matchAll: async () => windows, openWindow: async (address: string) => void seen.opened.push(address), claim: async () => {} },
    navigator: { setAppBadge: async (count: number) => void (seen.badge = count), clearAppBadge: async () => void (seen.badge = 0) },
    caches: { match: async () => new Response('the key'), open: async () => ({ put: async (_: string, answer: Response) => void (seen.laid = (await answer.json()).address) }) },
    skipWaiting: async () => {},
  });
  await import('../worker.ts');
  const happens = async (type: string, event: object = {}) => {
    const works: Promise<unknown>[] = [];
    acts[type]!({ ...event, waitUntil: (work: Promise<unknown>) => works.push(work) });
    await Promise.all(works);
  };
  return { seen, happens, has: (...some: object[]) => void (windows = some) };
}
const windowOf = (seen: Awaited<ReturnType<typeof startWorker>>['seen'], more: object) => ({
  focused: false, visibilityState: 'hidden', postMessage: (target: { address: string }) => seen.told.push(target), focus: async () => void seen.focused++, ...more,
});

test('a push is always shown, also one that cannot be read, and sets the number on the icon', async () => {
  const { seen, happens } = await startWorker();
  await happens('push', { data: { json: () => ({ version: 1, title: 'Kitchen', body: 'Asks to run a command', tag: 'chat c1', chatId: 'c1', goalId: null, badge: 2 }) } });
  expect(seen.shown[0]).toEqual(['Kitchen', { body: 'Asks to run a command', tag: 'chat c1', renotify: true, data: { chatId: 'c1', goalId: null } }]);
  expect(seen.badge).toBe(2);
  await happens('push', { data: { json: () => JSON.parse('no json') } });
  await happens('push', { data: null });
  expect(seen.shown.slice(1).map(([title]) => title)).toEqual(['CinderTrack', 'CinderTrack']);
  expect(seen.badge).toBe(0);
});

test('a tap opens its chat or goal in the window that is used, or a new one, and lays the target down', async () => {
  const { seen, happens, has } = await startWorker();
  const tap = (data: unknown) => happens('notificationclick', { notification: { data, close: () => {} } });
  await tap({ chatId: 'c 1', goalId: null });
  expect(seen.opened).toEqual([addressOf({ view: 'chat', chatId: 'c 1' })]);
  const other = { postMessage: () => { throw new Error('the wrong window'); } };
  has(windowOf(seen, other), windowOf(seen, { visibilityState: 'visible' }));
  await tap({ chatId: 'c1', goalId: 'g1' });
  expect(seen.told.map(({ address }) => address)).toEqual([addressOf({ view: 'goal', goalId: 'g1' })]);
  expect([seen.laid, seen.focused]).toEqual(['/goal/g1', 1]);
  has(windowOf(seen, { focus: () => Promise.reject(new Error('not allowed')) }));
  await tap(null);
  expect([seen.laid, seen.opened.length]).toEqual(['/', 1]);
});

test('an address the browser threw away is renewed', async () => {
  const told: unknown[] = [];
  vi.stubGlobal('fetch', async (where: string, { body, headers }: RequestInit = {}) => {
    if (where === '/api/door') return Response.json({ door: 'one', now: 0 });
    if (new Headers(headers).get('x-cindertrack-proof') !== hmac('the key', 'door one')) return new Response('', { status: 401 });
    if (body) told.push(JSON.parse(String(body)).endpoint);
    return Response.json({ key: 'KEY', on: true });
  });
  const { happens } = await startWorker();
  await happens('pushsubscriptionchange');
  await waitFor(() => expect(told).toEqual(['https://push.example/2']));
});

test.each([
  ['127.0.0.1', 'new', 'old'], ['localhost', 'new', 'old'], ['[::1]', 'new', 'old'], ['desk.example', 'old', 'old'],
])('at %s the page opens as the %s one, and without the core or while it has none as the %s one', async (hostname, there, alone) => {
  const origin = `http://${hostname}:3010`;
  vi.stubGlobal('location', { origin, hostname });
  const { happens } = await startWorker();
  const box = { match: async () => new Response('old'), addAll: async () => {}, put: async () => {} };
  Object.assign(self.caches, { keys: async () => ['app /assets/old.js'], open: async () => box });
  const open = async () => {
    let answer: Promise<Response> | undefined;
    await happens('fetch', { request: { method: 'GET', mode: 'navigate', url: `${origin}/chat/c1` }, respondWith: (its: Promise<Response>) => (answer = its) });
    return (await answer!).text();
  };
  vi.stubGlobal('fetch', async () => new Response('new'));
  expect(await open()).toBe(there);
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no core')));
  expect(await open()).toBe(alone);
  vi.stubGlobal('fetch', async () => new Response('not built', { status: 404 }));
  expect(await open()).toBe(alone);
});

beforeEach(() => void vi.resetModules());
