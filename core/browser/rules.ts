import { lookup } from 'node:dns/promises';
import { BlockList, isIP, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

import type { RefusedHost } from '../../protocol/browser.ts';
import { chatFolderIn } from '../closed.ts';
import { realOf } from '../files/grounds.ts';
import { within as isIn } from '../files/places.ts';

export type Who = 'agent' | 'person';
/** Who opens something, and for which project. */
export interface Asker {
  who: Who;
  projectId: string;
}
export interface No {
  ok: false;
  code: 'kind' | 'no-address' | 'no-such-name' | 'closed' | 'own';
  text: string;
  /** With `closed`: what the person can allow. */
  refused?: RefusedHost;
}
/** Where a connection may go: to these, and not to what the name leads to a moment later. */
export type Way = { ok: true; addresses: string[] } | No;

export interface Grounds {
  /** The data folder of the core. */
  home: string;
  /** Whether a file outside it may be opened. */
  mayOpen?(file: string): boolean;
  /** Ports of this computer behind which CinderTrack itself listens. */
  corePorts(): number[];
  /** Ports the project's own programs listen on. */
  projectPorts(projectId: string): Promise<number[]>;
  /** What the person opened for the agents of this project, as `hostOf` writes it. */
  allowed(projectId: string): string[];
  resolve?(host: string): Promise<string[]>;
  /** The networks this computer stands in, as `address/bits`. */
  ownNets?(): string[];
}

export type Rules = ReturnType<typeof createRules>;

/** The only place that decides which address may be reached. `open` is asked for what somebody types, `connect` for every single connection. */
export function createRules({ home, mayOpen = () => true, corePorts, projectPorts, allowed, resolve = resolveHere, ownNets = netsHere }: Grounds) {
  async function connect(host: string, port: number, { who, projectId }: Asker): Promise<Way> {
    const bare = host.replace(/^\[|\]$|\.$/g, '');
    const addresses = isIP(bare) ? [bare] : /(^|\.)localhost$/.test(bare) ? ['127.0.0.1', '::1'] : await resolve(bare);
    if (addresses.length === 0) return no('no-such-name', `There is no computer named ${bare}.`);
    const nets = ownNets();
    // One bad address among good ones is enough: which of them is taken is not ours to say.
    const places = new Set(addresses.map((address) => placeOf(address, nets)));
    if (places.has('here') && corePorts().includes(port)) return no('own', `${host}:${port} is CinderTrack itself. It is not opened in here.`);
    const yes: Way = { ok: true, addresses };
    if (who === 'person' || (places.size === 1 && places.has('web'))) return yes;

    const name = isIPv6(bare) ? `[${bare}]` : bare;
    const open = allowed(projectId);
    if (open.includes(`${name}:${port}`)) return yes;
    // Without a port a name of this computer would open every program that runs on it.
    if (!places.has('here') && open.includes(name)) return yes;
    if (places.has('here') && places.size === 1 && (await projectPorts(projectId)).includes(port)) return yes;
    const isHere = places.has('here');
    return no('closed', isHere
      ? `${name}:${port} leads to a program on this computer that is not of this project, which is closed to agents. The person can allow "${name}:${port}" for this project.`
      : `${name}:${port} is in the home network, which is closed to agents. The person can allow "${name}:${port}" for this project.`, { host: `${name}:${port}`, where: isHere ? 'here' : 'inside' });
  }

  async function open(text: string, asker: Asker): Promise<{ ok: true; url: string } | No> {
    const url = addressOf(text);
    if (!url) return no('no-address', `${JSON.stringify(text.slice(0, 200))} is no address.`);
    const yes = { ok: true as const, url: url.href };
    if (url.href === 'about:blank') return yes;
    if (url.protocol === 'file:' && asker.who === 'person') return isOwnFile(url) ? no('own', 'This is CinderTrack\'s own data. It is not opened in here.') : yes;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return no('kind', `Addresses that begin with ${url.protocol} are not opened in here, only http and https.`);
    const way = await connect(url.hostname, Number(url.port) || (url.protocol === 'https:' ? 443 : 80), asker);
    return way.ok ? yes : way;
  }

  /** Links are followed, so no other name leads there. The folders of chats lie in our data too, and what is made in them is the person's. */
  function isOwnFile(url: URL): boolean {
    let file;
    try {
      file = fileURLToPath(url);
    } catch {
      // Such as a file of another computer.
      return true;
    }
    const [data, real] = [realOf(home), realOf(file)];
    return (isIn(data, real) !== null && chatFolderIn(data, real) === null) || !mayOpen(file);
  }

  return { connect, open, isOwnFile };
}

const no = (code: No['code'], text: string, refused?: RefusedHost): No => ({ ok: false, code, text, ...(refused && { refused }) });

/** What somebody typed, with the beginning they left out. */
function addressOf(text: string): URL | null {
  const typed = text.trim();
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(typed) || /^(about|blob|data|file|javascript|mailto|view-source):/i.test(typed)) return URL.parse(typed);
  const url = URL.parse(`http://${typed}`);
  const isPlain = !url || url.port !== '' || isIP(url.hostname.replace(/^\[|\]$/g, '')) || /(^|\.)(localhost|local)$/.test(url.hostname);
  return isPlain ? url : URL.parse(`https://${typed}`);
}

/** `name` or `name:port`, the way a browser writes it, so that two spellings are one; null: this is no host. */
export function hostOf(text: string): string | null {
  const [, scheme, rest] = text.trim().match(/^(?:([a-z][a-z\d+.-]*):\/\/)?(.*)$/is)!;
  if (scheme && !/^https?$/i.test(scheme)) return null;
  const url = URL.parse(`http://${rest}`);
  if (!url?.hostname) return null;
  // URL leaves out the port 80 of http, which here says something.
  const port = url.port || rest!.match(/^[^/?#]*:0*(80)(?=$|[/?#])/)?.[1];
  return url.hostname.replace(/\.$/, '') + (port ? `:${port}` : '');
}

/** Both lists are from the public registries of IANA, "IPv4 Special-Purpose Address Space" and "IPv6 Special-Purpose Address Space"; 224.0.0.0/4 is multicast, which has a registry of its own. */
const closed4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
];
/** Of the one part of IPv6 that is the open net: tunnels that carry another address in them, and examples. */
const closed6 = ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'];

const listOf = (nets: string[]) => {
  const list = new BlockList();
  for (const net of nets) {
    const [address, bits] = net.split('/') as [string, string];
    list.addSubnet(address, Number(bits), isIPv6(address) ? 'ipv6' : 'ipv4');
  }
  return list;
};
const closed = listOf([...closed4, ...closed6]);
const openNet6 = listOf(['2000::/3']);

/** `here` is this computer under any of its addresses, `inside` everything else that is not the open net. */
export function placeOf(written: string, nets: string[]): 'here' | 'inside' | 'web' {
  const address = within(written.replace(/%.*$/, ''));
  const kind = isIPv6(address) ? 'ipv6' : 'ipv4';
  if (/^(127\.|0\.|::1?$)/.test(address)) return 'here';
  if (nets.some((net) => plain(net.split('/')[0]!) === address)) return 'here';
  if (closed.check(address, kind) || listOf(nets).check(address, kind)) return 'inside';
  return kind === 'ipv4' || openNet6.check(address, kind) ? 'web' : 'inside';
}

const plain = (address: string) => (isIPv6(address) ? URL.parse(`http://[${address}]`)!.hostname.slice(1, -1) : address);

/** The address of IPv4 that one of IPv6 only carries, as `::ffff:127.0.0.1` does; else the address itself, in its short form. */
function within(address: string): string {
  const short = plain(address);
  const [, high, low] = short.match(/^(?:::ffff:|64:ff9b::)([\da-f]{1,4}):([\da-f]{1,4})$/) ?? [];
  if (!high) return short;
  return [high, low].flatMap((part) => [Number.parseInt(part!, 16) >> 8, Number.parseInt(part!, 16) & 255]).join('.');
}

export const resolveHere = (host: string) => lookup(host, { all: true }).then((found) => found.map(({ address }) => address), () => []);
export const netsHere = () => Object.values(networkInterfaces()).flatMap((some) => (some ?? []).map(({ cidr }) => cidr)).filter((cidr) => cidr !== null);
