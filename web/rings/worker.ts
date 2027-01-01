// The service worker: it shows rings and opens what they are about, and it has the files of the app at hand, so that the page is there before the line is or
// without one. Whether they are still those of the core it asks each time; what the core answers under `/api` never comes by here.
// It must import nothing: the build gives it one file of its own.

interface Extendable { waitUntil(work: Promise<unknown>): void }
interface Client { url: string; focused: boolean; visibilityState: string; focus(): Promise<unknown>; postMessage(message: unknown): void }
interface Scope {
  registration: { showNotification(title: string, options: object): Promise<void>; pushManager: { subscribe(options: object): Promise<{ toJSON(): { endpoint?: string; keys?: object } }> } };
  clients: { matchAll(options: object): Promise<Client[]>; openWindow(address: string): Promise<unknown>; claim(): Promise<void> };
  navigator: { setAppBadge?(count: number): Promise<void>; clearAppBadge?(): Promise<void> };
  caches: CacheStorage;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate' | 'pushsubscriptionchange', act: (event: Extendable) => void): void;
  addEventListener(type: 'push', act: (event: Extendable & { data: { json(): unknown } | null }) => void): void;
  addEventListener(type: 'fetch', act: (event: Extendable & { request: Request; respondWith(answer: Promise<Response>): void }) => void): void;
  addEventListener(type: 'message', act: (event: Extendable & { data: unknown; ports: readonly MessagePort[] }) => void): void;
  addEventListener(type: 'notificationclick', act: (event: Extendable & { notification: { data: unknown; close(): void } }) => void): void;
}
const scope = self as unknown as Scope;

/** What `core/push/words.ts` sends. This worker may be older or newer than the core, so nothing is taken for granted. */
interface Ring { title: string; body: string; tag: string; chatId: string | null; goalId: string | null; badge: number; about: unknown }

const text = (value: unknown) => (typeof value === 'string' ? value : '');
function ringOf(data: { json(): unknown } | null): Ring {
  let sent: Record<string, unknown> = {};
  try {
    sent = (data?.json() ?? {}) as Record<string, unknown>;
  } catch {
    // Something has to be shown all the same: a phone takes the right to ring away after a few silent ones.
  }
  return {
    title: text(sent.title) || 'CinderTrack', body: text(sent.body), tag: text(sent.tag) || 'ring',
    chatId: text(sent.chatId) || null, goalId: text(sent.goalId) || null, badge: Number(sent.badge) || 0, about: sent.about ?? null,
  };
}

/** As `frame/place.ts` writes them. */
const addressOf = ({ chatId, goalId }: Partial<Ring>) => (goalId ? `/goal/${encodeURIComponent(goalId)}` : chatId ? `/chat/${encodeURIComponent(chatId)}` : '/');

async function show(ring: Ring): Promise<void> {
  const { title, body, tag, chatId, goalId, badge, about } = ring;
  // The page draws it before the core has answered. It goes with what this device keeps when it is signed out.
  if (about && chatId) await scope.caches.open('rings').then((cache) => cache.put('/ring-about', new Response(JSON.stringify({ chatId, item: about })))).catch(() => {});
  await scope.registration.showNotification(title, { body, tag, renotify: true, data: { chatId, goalId } });
  // Only now, while the app is closed, can the number on its icon be set.
  await (badge ? scope.navigator.setAppBadge?.(badge) : scope.navigator.clearAppBadge?.())?.catch(() => {});
}

async function openFor(about: Partial<Ring>): Promise<void> {
  const target = { address: addressOf(about), at: Date.now() };
  // Laid down first: on an iPhone the message below is often lost, and the page looks here when it is back.
  await scope.caches.open('rings').then((cache) => cache.put('/ring-target', new Response(JSON.stringify(target)))).catch(() => {});
  const windows = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const best = windows.find(({ focused }) => focused) ?? windows.find(({ visibilityState }) => visibilityState === 'visible') ?? windows[0];
  if (!best) return void (await scope.clients.openWindow(target.address));
  best.postMessage(target);
  await best.focus().catch(() => {});
}

/** As `live/key.ts` has it, which leaves the key where a worker finds it. */
async function proof(): Promise<Record<string, string>> {
  const key = await (await scope.caches.match('/key'))?.text();
  if (!key) return {};
  const { door } = (await (await fetch('/api/door', { method: 'POST' })).json()) as { door: string };
  const utf8 = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', utf8.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', secret, utf8.encode(`door ${door}`)));
  return { 'x-cindertrack-proof': [...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
}

/** The browser threw the address away: a new one, or this device never rings again. */
async function renew(): Promise<void> {
  const headers = await proof();
  const { key } = (await (await fetch('/api/push', { headers })).json()) as { key: string };
  const { endpoint, keys } = (await scope.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
  await fetch('/api/push', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ endpoint, keys }) });
}

// ---- The files of the app: one box for each version, named by what its page begins with

const boxes = async () => (await scope.caches.keys()).filter((name) => name.startsWith('app '));
/** The newest that is whole: its page was laid down last. */
async function whole(): Promise<{ box: Cache; page: Response } | null> {
  for (const name of (await boxes()).reverse()) {
    const box = await scope.caches.open(name);
    const page = await box.match('/shell');
    if (page) return { box, page };
  }
  return null;
}

/** Fetches what the core hands out now. The version before stays, for a page that is still open and asks for more of it. */
async function renewApp(): Promise<void> {
  const answer = await fetch('/', { cache: 'no-store' });
  const page = answer.ok && !answer.redirected ? await answer.clone().text() : '';
  const files = [...new Set(page.match(/\/assets\/[\w.-]+/g) ?? [])];
  // Somebody else has answered, such as the sign-in page of a network.
  if (files.length === 0) return;
  const name = `app ${files.join(' ')}`;
  const before = (await boxes()).filter((one) => one !== name);
  const box = await scope.caches.open(name);
  await box.addAll(files);
  await box.put('/shell', answer);
  for (const old of before.slice(0, -1)) await scope.caches.delete(old);
}

async function fileOf(request: Request): Promise<Response> {
  const known = await scope.caches.match(request, { ignoreVary: true });
  if (known) return known;
  const answer = await fetch(request);
  if (answer.ok) await whole().then((its) => its?.box.put(request, answer.clone())).catch(() => {});
  return answer;
}

/** The core is on this computer, as in the desktop app: asked first it costs no time, and after an update its page is the new one at once. */
const isNear = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
scope.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin) return;
  if (pathname.startsWith('/assets/')) return event.respondWith(fileOf(request));
  // A place in the app. All else belongs to the core: what it answers, and pages agents have made.
  if (request.mode !== 'navigate' || /^\/(?:api|live|shells|mcp|health)(?:\/|$)|\.[^/]*$/.test(pathname)) return;
  event.respondWith(whole().then((its) => {
    if (!its) return fetch(request);
    event.waitUntil(renewApp().catch(() => {}));
    return isNear ? fetch(request).then((answer) => (answer.ok ? answer : its.page), () => its.page) : its.page;
  }));
});
/** From the page: `keep` names files it has loaded beside those it begins with, `renew` wants to know when the newest are here. */
scope.addEventListener('message', (event) => {
  const { keep, renew } = (event.data ?? {}) as { keep?: string[]; renew?: true };
  if (renew) event.waitUntil(renewApp().then(() => event.ports[0]?.postMessage(true), () => event.ports[0]?.postMessage(false)));
  if (Array.isArray(keep)) event.waitUntil(whole().then(async (its) => {
    if (!its) await renewApp();
    const { box } = its ?? (await whole())!;
    for (const file of keep) if (/^\/assets\/[\w.-]+$/.test(file) && !(await box.match(file))) await box.add(file);
  }).catch(() => {}));
});

scope.addEventListener('install', () => void scope.skipWaiting());
scope.addEventListener('activate', (event) => event.waitUntil(scope.clients.claim()));
scope.addEventListener('push', (event) => event.waitUntil(show(ringOf(event.data))));
scope.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openFor((event.notification.data ?? {}) as Partial<Ring>));
});
scope.addEventListener('pushsubscriptionchange', (event) => event.waitUntil(renew()));

// Without an import or export TypeScript would take the names above for the whole project's.
export {};
