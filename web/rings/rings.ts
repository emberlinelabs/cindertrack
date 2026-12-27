import { z } from 'zod';
import type { GoalLine } from '../../protocol/goals.ts';
import { ItemSchema } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { go, placeAt } from '../frame/place.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';

/** `home`: only the app on the Home Screen can ring; `https`: this address is not safe enough for the browser. */
export type RingsState = 'on' | 'off' | 'refused' | 'home' | 'https' | 'impossible';

const PushSchema = z.object({ key: z.string(), on: z.boolean() });
const RungSchema = z.object({ error: z.string().nullable() });

// An iPad calls itself a Mac; only its touch screen tells them apart.
const isApple = () => /iphone|ipad/i.test(navigator.userAgent) || (/mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia('(display-mode: standalone)').matches;

let registered: Promise<ServiceWorkerRegistration> | null = null;
/** The build gives the worker this address without a hash: a browser looks for a newer one at the same place. */
function worker(): Promise<ServiceWorkerRegistration> {
  registered ??= navigator.serviceWorker.register('/rings.js').then(() => navigator.serviceWorker.ready);
  registered.catch(() => (registered = null));
  return registered;
}

const wait = (ms: number) => new Promise<false>((resolve) => setTimeout(() => resolve(false), ms));
const canKeep = () => window.isSecureContext && 'serviceWorker' in navigator && !import.meta.env.DEV;

/** Has the worker lay the files of this page aside, so that the next one is there at once. */
export async function keepApp(): Promise<void> {
  if (!canKeep()) return;
  // Once the first picture stands: the line belongs to that.
  await wait(3000);
  const files = performance.getEntriesByType('resource').flatMap(({ name }) => { const { origin, pathname } = new URL(name); return origin === location.origin && pathname.startsWith('/assets/') ? [pathname] : []; });
  (await worker()).active?.postMessage({ keep: [...new Set(files)] });
}
/** Whether the files the core hands out now are here: without them a page loaded anew would be the old one again. */
export async function renewApp(): Promise<boolean> {
  if (!canKeep() || !navigator.serviceWorker.controller) return true;
  const { port1, port2 } = new MessageChannel();
  navigator.serviceWorker.controller.postMessage({ renew: true }, [port2]);
  return Promise.race([new Promise<boolean>((resolve) => (port1.onmessage = ({ data }) => resolve(data === true))), wait(60_000)]);
}

const AboutSchema = z.object({ chatId: z.string(), item: ItemSchema });
/** What the last ring was about: it stands in its chat before the core has answered. */
async function takeAbout(): Promise<void> {
  const cache = await caches.open(place.cache);
  const found = await cache.match('/ring-about');
  if (!found) return;
  await cache.delete('/ring-about');
  const read = AboutSchema.safeParse(await found.json().catch(() => null));
  if (read.success) here().store.takeAsk(read.data.chatId, read.data.item);
}

const canRing = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** How it stands on this device, as the browser and the core say it now. */
export async function ringsHere(): Promise<RingsState> {
  if (!window.isSecureContext) return 'https';
  if (!canRing()) return isApple() && !isInstalled() ? 'home' : 'impossible';
  if (Notification.permission === 'denied') return 'refused';
  if (Notification.permission !== 'granted') return 'off';
  try {
    const mine = await (await worker()).pushManager.getSubscription();
    return mine && (await ask(PushSchema, '/api/push')).on ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

const tell = async (subscription: PushSubscription): Promise<string | null> => {
  const { endpoint, keys } = subscription.toJSON();
  return (await ask(RungSchema, '/api/push', { method: 'POST', body: { endpoint, keys } })).error;
};

/** To be called straight from a press, or an iPhone refuses for good. Gives back why the first ring did not get through. */
export async function turnRingsOn(): Promise<string | null> {
  if ((await Notification.requestPermission()) !== 'granted') return null;
  const { pushManager } = await worker();
  const { key } = await ask(PushSchema, '/api/push');
  // One that belongs to keys the core no longer has is worthless, and the browser takes no new one beside it.
  await (await pushManager.getSubscription())?.unsubscribe();
  return tell(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
}

export async function turnRingsOff(): Promise<void> {
  await ask(z.unknown(), '/api/push', { method: 'DELETE' });
  await (await (await worker()).pushManager.getSubscription())?.unsubscribe();
}

export const tryRing = async (): Promise<string | null> => (await ask(RungSchema, '/api/push/try', { method: 'POST' })).error;

const isAsleep = ({ sleepsUntil }: ChatLine) => sleepsUntil !== null && sleepsUntil > Date.now();
/** As the core counts it (`core/push/words.ts`): of a helper only what no agent answers. */
const wantsPerson = (chat: ChatLine) => chat.archivedAt === null && !isAsleep(chat) && (chat.parentChatId ? chat.helper?.asks === 'person' : chat.unread || chat.state === 'asking');

/** Whether what a ring was about still waits for somebody. */
export function stillStands({ chatId, goalId }: { chatId: string | null; goalId: string | null }, chat: (id: string) => ChatLine | undefined, goal: (id: string) => GoalLine | undefined): boolean {
  if (goalId) return ['needs-you', 'ready'].includes(goal(goalId)?.state ?? '');
  if (chatId) {
    const line = chat(chatId);
    return line !== undefined && wantsPerson(line);
  }
  return true;
}

const TargetSchema = z.object({ address: z.string().startsWith('/'), at: z.number() });
/** Where the worker lays down what a tap has to open: on an iPhone its message is often lost. */
const place = { cache: 'rings', name: '/ring-target' };
const looks = [0, 100, 400, 1000, 2000, 4000, 7000, 10_000];
const goodFor = 5 * 60_000;
let opened = 0;

/** Once for each tap; a newer one wins over an older. */
function open(target: unknown): void {
  const read = TargetSchema.safeParse(target);
  if (!read.success || read.data.at <= opened || Date.now() - read.data.at > goodFor) return;
  opened = read.data.at;
  go(placeAt(new URL(read.data.address, location.origin)));
}

async function lookForTarget(): Promise<void> {
  const cache = await caches.open(place.cache);
  const found = await cache.match(place.name);
  if (!found) return;
  await cache.delete(place.name);
  await takeAbout();
  open(await found.json().catch(() => null));
}

/** At the start of the page, once the line is open: it takes up what a tap wanted, and keeps the icon and the rings on the screen true. */
export function startRings(): void {
  if (!window.isSecureContext || !canRing() || import.meta.env.DEV) return;
  navigator.serviceWorker.addEventListener('message', ({ data }) => open(data));
  const cameBack = () => {
    if (document.visibilityState === 'visible') for (const wait of looks) setTimeout(() => void lookForTarget().catch(() => {}), wait);
  };
  document.addEventListener('visibilitychange', cameBack);
  void takeAbout().catch(() => {});
  cameBack();

  void worker().then(async (registration) => {
    if (Notification.permission === 'granted') {
      // Browsers change the address without a word, and the core may have forgotten it.
      const mine = await registration.pushManager.getSubscription();
      if (mine) await tell(mine).catch(() => {});
    }
    const { store } = here();
    let last: unknown = null;
    let count = -1;
    const look = async () => {
      const { chats } = store.lists();
      if (store.line().is !== 'on' || chats === last) return;
      last = chats;
      const now = chats.filter(wantsPerson).length;
      if (now !== count) void (now ? navigator.setAppBadge?.(now) : navigator.clearAppBadge?.())?.catch(() => {});
      count = now;
      for (const ring of await registration.getNotifications()) if (ring.data && !stillStands(ring.data, store.chat, store.goal)) ring.close();
    };
    store.subscribe(() => void look());
    void look();
  }).catch((error) => console.error('Rings cannot work here:', error));
}
