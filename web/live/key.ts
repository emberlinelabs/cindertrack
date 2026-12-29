import { z } from 'zod';
import { noLine, Refused } from './connection.ts';
import { hmac } from './hmac.ts';

// The half of the sign-in that no cookie holds; `core/auth/gate.ts` says what for and how. It never leaves this browser.

const storedAs = 'cindertrack.key';
/** For the service worker, which sees no `localStorage`. */
const forWorker = ['cindertrack', '/key'] as const;
const DoorSchema = z.object({ door: z.string(), now: z.number(), key: z.string().optional(), program: z.string().optional(), isOverheard: z.boolean().optional(), isFar: z.boolean().optional() });

/** Where nothing can be stored, it lives as long as the page. */
let held: string | null = null;
let door = '';
let ahead = 0;
let program = 'npx cindertrack';
let isHeard = false;
let isFar = false;
let asking: Promise<void> | null = null;
/** The same address again as long as its ticket is good: another one would load the picture anew. */
const tickets = new Map<string, { key: string; day: number; address: string }>();

function stored(): string | null {
  try {
    return localStorage.getItem(storedAs);
  } catch {
    return held;
  }
}

/** Null when this device is signed out. */
export function keepKey(key: string | null): void {
  held = key;
  try {
    if (key) localStorage.setItem(storedAs, key);
    else localStorage.removeItem(storedAs);
  } catch {
    // Full or forbidden.
  }
  giveToWorker(key).catch(() => {});
}

async function giveToWorker(key: string | null): Promise<void> {
  // Not there on a plain http address, and neither is the worker.
  if (!('caches' in globalThis)) return;
  const [box, name] = forWorker;
  const cache = await caches.open(box);
  await (key ? cache.put(name, new Response(key)) : Promise.all([cache.delete(name), caches.delete('rings')]));
}

/** Another word for each sign-in, that says nothing of the key. Empty: signed out. */
export function whose(): string {
  const key = stored();
  return key ? hmac(key, 'whose') : '';
}

const askDoor = () => fetch('/api/door', { method: 'POST', signal: AbortSignal.timeout(10_000) });
/** What `early-door.js` has asked for this page, while its files were still on their way. */
const early = globalThis as { askedDoor?: Promise<Response> | undefined };

/** Asks which core is there. A page that is signed in from before there were keys gets its own with that. */
export function meet(): Promise<void> {
  const asked = early.askedDoor;
  early.askedDoor = undefined;
  asking ??= (asked?.catch(askDoor) ?? askDoor())
    .then(async (answer) => {
      if (!answer.ok) throw new Error(`The door: ${answer.status}`);
      const said = DoorSchema.parse(await answer.json());
      door = said.door;
      ahead = said.now - Date.now();
      program = said.program ?? program;
      isHeard = said.isOverheard ?? false;
      isFar = said.isFar ?? false;
      if (said.key) keepKey(said.key);
    })
    .finally(() => (asking = null));
  return asking;
}

/** How the command is called on the computer of this core. */
export const programThere = (): string => program;

/** Over the same Wi-Fi, as the core sees it: no secret goes that way. A proxy of the person's own is none of that, also by plain HTTP. */
export const isOverWifi = (): boolean => isHeard;

/** Over the address that is open to the internet, as the core sees it: there a code alone lets nobody in. */
export const isFromFar = (): boolean => isFar;

/** A time of the core, by the clock of this device: the two may be minutes apart. */
export const byOurClock = (at: number): number => at - ahead;

/** Whoever listens on the way can read along: plain HTTP, and not from this computer itself. */
const isPlain = (): boolean => location.protocol === 'http:' && !/^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/** That this page has the key, for the core that runs now and no other. Empty: it has none. On a plain way it goes out with a request never as it is, see `shownFor`. */
export function proof(): string {
  const key = stored();
  // There the clocks belong to it: a page that has slept over a change of one asks anew.
  return key ? hmac(key, `door ${door}`) + (isPlain() ? ` ${Math.round(ahead / 60_000)}` : '') : '';
}

/** What a request shows: `used`, or where others listen a proof for this one request, that is worth nothing a second time (`core/auth/gate.ts`). */
function shownFor(used: string, method: string, where: string): string {
  const key = stored();
  if (!used || !key || !isPlain()) return used;
  const { pathname, search } = new URL(where, location.origin);
  const [at, word] = [Date.now() + ahead, Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')];
  return `${at}.${word}.${hmac(key, `once ${door} ${at} ${word} ${method} ${pathname}${search}`)}`;
}

/** Refused with this proof: was it only one for a core that is gone? Rejects when nobody answers. */
export async function isStale(used: string): Promise<boolean> {
  await meet();
  return proof() !== used;
}

/** `fetch` for everything the core answers under `/api`. Rejects with `Refused` when nobody answers. */
export async function toCore(where: string, init: RequestInit = {}): Promise<Response> {
  const send = (mine: string) => fetch(where, mine ? { ...init, headers: { ...(init.headers as Record<string, string>), 'x-cindertrack-proof': shownFor(mine, (init.method ?? 'GET').toUpperCase(), where) } } : init).catch((error) => {
    throw init.signal?.aborted ? error : new Refused(noLine);
  });
  // Only while it is being asked anyway.
  if (asking) await asking.catch(() => {});
  const used = proof();
  const answer = await send(used);
  if (answer.status !== 401 || !(await isStale(used).catch(() => false))) return answer;
  return send(proof());
}

/** Sends a file, for `fetch` does not say how much has gone out. `begun` gets the request before it goes, and again if it has to go twice. */
export function sendToCore(where: string, body: Blob, begun: (request: XMLHttpRequest) => void, mayGoAgain = true): Promise<XMLHttpRequest> {
  const used = proof();
  const request = new XMLHttpRequest();
  return new Promise((resolve) => {
    begun(request);
    request.addEventListener('loadend', async () => {
      const goesAgain = request.status === 401 && mayGoAgain && (await isStale(used).catch(() => false));
      resolve(goesAgain ? sendToCore(where, body, begun, false) : request);
    });
    request.open('POST', where);
    if (used) request.setRequestHeader('x-cindertrack-proof', shownFor(used, 'POST', where));
    request.send(body);
  });
}

/** A line to the core: an address that begins with "/". */
export const lineToCore = (where: string, used = proof()): WebSocket =>
  new WebSocket(location.origin.replace(/^http/, 'ws') + where, used ? ['cindertrack', shownFor(used, 'GET', where)] : []);

/** An address under `/api` for what the browser fetches by itself: a picture, a download, a frame. It opens this one thing, until tomorrow. */
export function forBrowser(where: string): string {
  const key = stored();
  if (!key) return where;
  const day = Math.floor((Date.now() + ahead) / (24 * 60 * 60_000));
  const known = tickets.get(where);
  if (known?.key === key && day - known.day <= 1) return known.address;
  const { pathname, search } = new URL(where, location.href);
  const address = pathname + search;
  const made = `${address}${search ? '&' : '?'}ticket=${day}.${hmac(key, `file ${day} ${address}`).slice(0, 32)}`;
  tickets.set(where, { key, day, address: made });
  return made;
}
