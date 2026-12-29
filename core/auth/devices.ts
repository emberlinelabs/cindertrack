import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../../protocol/ids.ts';
import type { Device, Ports } from '../live/ports.ts';
import { plain } from '../plain.ts';

const minute = 60_000;
const longestAway = 90 * 24 * 60 * minute;

export type Devices = ReturnType<typeof createDevices>;

/** `mark`: what its tokens begin with, from which the door of this computer sees to which person's core they lead (`people/people.ts`). */
export function createDevices(table: Ports['devices'], mark = '') {
  const listeners = new Set<(id: string) => void>();

  function remove(id: string): boolean {
    const removed = table.remove(id);
    if (removed) for (const listener of listeners) listener(id);
    return removed;
  }

  /** Written at most once a minute. A device gets in also when this cannot be written. */
  function here(device: Device): void {
    const now = Date.now();
    if (now - device.seenAt < minute) return;
    try {
      table.change(device.id, { seenAt: now });
      device.seenAt = now;
    } catch (error) {
      console.error('When a device was last here could not be written:', error);
    }
  }

  /** Whose token it is; that alone lets no page in. Throws when the store does: that is no refusal, and must not sign anybody out. */
  function holderOf(token: string): Device | null {
    const device = table.byTokenHash(hashOf(token));
    if (!device) return null;
    if (Date.now() - device.seenAt > longestAway) {
      remove(device.id);
      return null;
    }
    here(device);
    return device;
  }

  return {
    list: table.list,
    here,
    /** `isPage`: with a key, without which its token is worth nothing. `key`: one that both sides know already. `its`: what was settled before it came. */
    add(name: string, isPage: boolean, key = newKey(), its: { id?: string; token?: string } = {}): { device: Device; token: string } {
      const { id = newId(), token = mark + randomBytes(32).toString('base64url') } = its;
      const now = Date.now();
      const device = { id, name: nameOf(name), tokenHash: hashOf(token), pageKey: isPage ? key : null, createdAt: now, seenAt: now };
      table.add(device);
      return { device, token };
    },
    /** A program. The token of a page is none: a browser gives it to whoever listens on another port of this computer. */
    byToken(token: string): Device | null {
      const device = holderOf(token);
      return device?.pageKey ? null : device;
    },
    holderOf,
    keepKey: (id: string, pageKey: string): boolean => table.change(id, { pageKey }),
    name: (id: string, name: string): boolean => table.change(id, { name: nameOf(name) }),
    remove,
    removeOthers(id: string): void {
      for (const device of table.list()) if (device.id !== id) remove(device.id);
    },
    /** Hears of every device that was taken off, in the same moment. */
    onGone: (listener: (id: string) => void): void => void listeners.add(listener),
  };
}

export const newKey = () => randomBytes(32).toString('base64url');
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const nameOf = (name: string) => plain(name, 60) || 'Device';

/** "iPhone · Safari" out of what a browser says of itself. */
export function nameOfBrowser(userAgent = ''): string {
  const machine = [/iPhone/, /iPad/, /Android/, /Windows/, /Mac/, /Linux/].map((form) => userAgent.match(form)?.[0]).find(Boolean);
  // In this order: our own window and Edge also say Chrome, and all of them say Safari.
  const browsers: [RegExp, string][] = [[/CinderTrack\//, 'CinderTrack'], [/Edg/, 'Edge'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']];
  const browser = browsers.find(([form]) => form.test(userAgent))?.[1];
  return [machine, browser].filter(Boolean).join(' · ') || 'Device';
}
