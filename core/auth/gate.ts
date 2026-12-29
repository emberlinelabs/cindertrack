import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Device } from '../live/ports.ts';
import { Refusal } from '../refusal.ts';
import { newKey, type Devices } from './devices.ts';
import { isMarked, stranger, wayOf } from './far.ts';

export interface Visitor {
  /** The address the page of this visitor stands at, such as `https://mac.example.ts.net`. */
  address: string;
  /** A page in a browser, as far as the browser says so; a program sends no `Origin`. */
  isPage: boolean;
  /** It came over the Wi-Fi as it is, where others can read along (`wifi.ts`). */
  isOverheard?: boolean;
  /** It came over the address that is open to the internet: it may be anybody (`far.ts`). */
  isFar?: boolean;
}

export type Gate = ReturnType<typeof createGate>;
type Headers = Pick<IncomingMessage, 'headers'>;
type Asked = Headers & Partial<Pick<IncomingMessage, 'method' | 'url' | 'socket'>>;
/** How far the clock of a page and ours may be apart. */
const goodFor = 5 * 60_000;

/**
 * Who comes. A program shows its token. A page has two halves: a cookie, which no script can read but which the browser also sends to every
 * other port of this computer, and a key, which stands in the storage of its own address, port and all, and which is never sent. It proves that it has it:
 *
 * - `x-cindertrack-proof`, for a line the second word of its protocols: HMAC-SHA256 of `door <door>` with the key, in hex. `door` is another one
 *   at every start of the core, so what somebody catches who listens in the core's place while it is away is worth nothing when it is back.
 * - `?ticket=<day>.<mac>` at the end of an address the browser itself fetches (pictures, downloads): the first half of the HMAC of
 *   `file <day> <address>`. It opens that one address, for that day and the next.
 *
 * Whoever listens to a way without encryption could send a proof once more. So a page that came that way signs each request by itself,
 * `<time>.<word>.<mac>`: the HMAC of `once <door> <time> <word> <method> <address>`. Each is taken once and for five minutes, and over Wi-Fi no other is
 * taken at all, nor the token of a program.
 *
 * Over the address that is open to the internet comes anybody. Nobody listens there, so a proof is as good as at home; but only pages get in, by their
 * cookie and proof, and whoever is refused hears one thing, whatever it was. A code alone lets nobody in there (`knocks.ts`).
 */
export function createGate(parts: {
  devices: Devices;
  /** All addresses the app may be opened at. */
  addresses(): string[];
  /** The one for phones in the same Wi-Fi. */
  wifi?(): string | null;
  /** The one Tailscale leads here, and whether the person has opened it to the internet. */
  phone?(): { address: string | null; isOpen: boolean };
  /** Known only to who can read the owner's files. */
  secret: string;
  cookie: string;
}) {
  const { devices, addresses, wifi = () => null, phone = () => ({ address: null, isOpen: false }), secret, cookie } = parts;
  const door = randomBytes(16).toString('base64url');
  /** Keys for pages that were signed in before pages had one, until they have proved to have got them. */
  const offered = new Map<string, string>();

  const holderOf = (request: Headers): Device | null => {
    const token = cookieOf(request, cookie);
    return token ? devices.holderOf(token) : null;
  };
  /** The words of proofs that were taken, and until when each would be good. */
  const spent = new Map<string, number>();
  function provesOnce(request: Asked, key: string): boolean {
    const [, at, word, mac] = /^(\d{1,15})\.([\w-]{16,64})\.([0-9a-f]{64})$/.exec(proofOf(request)) ?? [];
    const now = Date.now();
    if (!mac || Math.abs(now - Number(at)) > goodFor || spent.has(word!)) return false;
    if (!isSame(mac, sign(key, `once ${door} ${at} ${word} ${request.method} ${request.url}`))) return false;
    // They stand in the order in which they end.
    for (const [one, until] of spent) {
      if (until >= now) break;
      spent.delete(one);
    }
    spent.set(word!, now + 2 * goodFor);
    return true;
  }
  /**
   * Tailscale marks what came through Funnel, and older ones only say from which address it came. While the address is open to the internet, a request
   * at it that says neither counts as far too, and so does one that a proxy of the person's own brings from outside: `Host` is what the client says, so
   * the two cannot be told apart. All of this only ever takes something away from who sends it.
   */
  function isFar({ headers }: Headers): boolean {
    if (isMarked(headers)) return true;
    const { address, isOpen } = phone();
    const way = wayOf(headers);
    const isThere = address !== null && hostsOf(address).includes(headers.host?.toLowerCase() ?? '');
    return way === 'far' ? isOpen || isThere : way === 'unsaid' && isOpen && isThere;
  }
  const proves = (request: Asked, key: string) => provesOnce(request, key) || (!isOverheard(request) && isSame(proofOf(request), sign(key, `door ${door}`)));

  /** A foreign page can send requests here, and with a name of its own that points to this computer it can even read the answers: so only names that are ours are heard. */
  function look(request: IncomingMessage): Visitor {
    const { host, origin } = request.headers;
    const far = isOverheard(request);
    const own = far ? [wifi() ?? []].flat() : addresses();
    if (far && bearerOf(request) !== null) throw new Refusal(403, 'not-over-wifi', 'Programs do not get in over Wi-Fi: their key could be read on the way.');
    const asked = own.find((address) => hostsOf(address).includes(host?.toLowerCase() ?? ''));
    if (!asked) throw foreign(host ? `The address ${JSON.stringify(host.slice(0, 200))} is not one CinderTrack knows. If it is yours, name it in CINDERTRACK_ADDRESSES and start again.` : 'The request names no address, so nobody can tell whether it is for CinderTrack.');
    if (origin !== undefined) {
      if (!own.includes(origin)) throw foreign(`The page at ${JSON.stringify(origin.slice(0, 200))} is not one CinderTrack knows. If it is yours, name it in CINDERTRACK_ADDRESSES and start again.`);
      return { address: origin, isPage: true, isOverheard: far };
    }
    // Pictures and scripts of foreign pages carry no Origin. A link that is followed is no harm.
    const site = request.headers['sec-fetch-site'];
    const opensPage = request.method === 'GET' && request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
    if ((site === 'cross-site' || site === 'same-site') && !opensPage) throw foreign('A page of another address asked for this. CinderTrack answers only its own pages.');
    return { address: asked, isPage: site !== undefined, isOverheard: far };
  }

  return {
    isFar,
    /** Before anything else, for every request. */
    letNear(request: IncomingMessage): Visitor {
      if (!isFar(request)) return look(request);
      try {
        // The mark is worth nothing where others listen: a code that is typed there would be asked about, and not refused.
        if (phone().isOpen && !isOverheard(request) && request.headers.authorization === undefined) return { ...look(request), isFar: true };
      } catch {
        // What was wrong is nobody's business there.
      }
      throw stranger();
    },
    door,
    /** The `door` for somebody who is not signed in: it opens nothing. Always the same, or a page that was signed out would take each for a new core, and one that changed at a start would say when that was. */
    noDoor: 'none',
    /** Whether its cookie is one of ours. That alone lets no page in. */
    isKnown: (request: Headers): boolean => holderOf(request) !== null,
    deviceOf(request: Asked): Device | null {
      const token = bearerOf(request);
      if (token) return devices.byToken(token);
      const device = holderOf(request);
      if (!device) return null;
      if (device.pageKey) return proves(request, device.pageKey) ? device : null;
      // Signed in before pages had a key. Its old page, still open, goes on with the cookie until a new one has proved its key.
      if (isOverheard(request) || isFar(request)) return null;
      if (proofOf(request) === '') return device;
      const key = offered.get(device.id);
      if (!key || !proves(request, key)) return null;
      try {
        devices.keepKey(device.id, key);
        offered.delete(device.id);
      } catch (error) {
        console.error('The key of a page could not be written down; it is asked for again:', error);
      }
      return device;
    },
    /** The page whose browser fetches exactly this address by itself, as its ticket says. */
    byTicket(request: Headers & { url?: string }): Device | null {
      const [, address, day, mac] = request.url?.match(/^(.+)[?&]ticket=(\d{1,9})\.([0-9a-f]{32})$/) ?? [];
      if (!mac || Math.abs(Number(day) - today()) > 1) return null;
      const device = holderOf(request);
      return device?.pageKey && isSame(mac, sign(device.pageKey, `file ${day} ${address}`).slice(0, 32)) ? device : null;
    },
    /** The key for a page that is signed in and has none. Once it has proved that it has it, nobody gets it again. */
    keyFor(request: Headers, { isOverheard = false, isFar = false }: Partial<Visitor> = {}): string | undefined {
      const device = holderOf(request);
      if (!device || device.pageKey || isOverheard || isFar) return undefined;
      const key = offered.get(device.id) ?? newKey();
      offered.set(device.id, key);
      return key;
    },
    /** The sign-in of a browser, to be set again when the page opens: browsers end a cookie after 400 days, whether it is used or not. */
    cookieAgain(request: IncomingMessage, address: string): string | null {
      const token = cookieOf(request, cookie);
      return token && devices.holderOf(token) ? cookieFor(cookie, token, address) : null;
    },
    /** Someone who can read the files of this account: the command line. */
    isComputer(request: IncomingMessage): boolean {
      const given = bearerOf(request);
      return given !== null && isSame(given, secret);
    },
  };
}

/** Everything else comes in at this computer's own address, or over a pipe that has none. */
export const isOverheard = ({ socket }: Asked): boolean => socket?.localAddress !== undefined && !/^(?:::ffff:)?127\.|^::1$/.test(socket.localAddress);

/** For all that lets somebody in, or spends the person's money, by being read once. */
export const notOverheard = () => new Refusal(403, 'not-over-wifi', 'This is not done over Wi-Fi: it could be read on the way. Do it on your computer.');
const foreign = (text: string) => new Refusal(403, 'foreign-address', text);

/** What `Host` may read for this address: a proxy may name the usual port or not. */
function hostsOf(address: string): string[] {
  const { host, port, protocol } = new URL(address);
  return port ? [host] : [host, `${host}:${protocol === 'https:' ? 443 : 80}`];
}

const digest = (text: string) => createHash('sha256').update(text).digest();
const isSame = (given: string, right: string) => timingSafeEqual(digest(given), digest(right));
const sign = (key: string, text: string) => createHmac('sha256', key).update(text).digest('hex');
const today = () => Math.floor(Date.now() / (24 * 60 * 60_000));
export const bearerOf = (request: Headers) => request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] ?? null;

/** A browser lets a page put no header on a line, but name the protocols it speaks: `cindertrack` and the proof. */
const proofOf = ({ headers }: Headers): string => String(headers['x-cindertrack-proof'] ?? headers['sec-websocket-protocol']?.split(',')[1]?.trim() ?? '');

export function cookieOf(request: Headers, name: string): string | null {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** Without `Max-Age` it would end with the browser. The server says when a device has been away too long. */
export function cookieFor(name: string, token: string | null, address: string): string {
  const age = token ? 400 * 24 * 60 * 60 : 0;
  return `${name}=${token ?? ''}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${address.startsWith('https:') ? '; Secure' : ''}`;
}
