import type { IncomingHttpHeaders } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { Refusal } from '../refusal.ts';

const near = new BlockList();
near.addSubnet('127.0.0.0', 8);
near.addAddress('::1', 'ipv6');
// Tailscale's own addresses.
near.addSubnet('100.64.0.0', 10);
near.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');

/** Of a request that came through Tailscale Funnel. Its proxy takes away what a client sent under this name (`addTailscaleIdentityHeaders` in Tailscale's `serve.go`). */
export const isMarked = (headers: IncomingHttpHeaders): boolean => headers['tailscale-funnel-request'] !== undefined;

/** What a request says of the way it took. `far`: from another place than this computer and the person's own network. `unsaid`: no proxy has laid an address on it. */
export function wayOf(headers: IncomingHttpHeaders): 'near' | 'far' | 'unsaid' {
  if (isMarked(headers)) return 'far';
  const through = [headers['x-forwarded-for'] ?? []].flat().join(',').split(',').map((one) => one.trim().replace(/^::ffff:/, '')).filter(Boolean);
  if (through.length === 0) return 'unsaid';
  return through.every((one) => isIP(one) && near.check(one, isIP(one) === 6 ? 'ipv6' : 'ipv4')) ? 'near' : 'far';
}

/** shortcut: a tunnel that does not say where a call came from looks like this computer; there the key alone protects. */
export const isFar = (headers: IncomingHttpHeaders): boolean => wayOf(headers) === 'far';

/** The one answer for all that somebody from far may not have, whatever it was and whether it is there. The page takes it for what it is: signed out. */
export const stranger = () => new Refusal(401, 'signed-out', 'This device is not signed in.');
