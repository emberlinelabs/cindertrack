import type { Base } from './open.ts';
import { tableOf } from './table.ts';

export interface Device {
  id: string;
  name: string;
  /** Never the token itself. */
  tokenHash: string;
  pageKey: string | null;
  createdAt: number;
  seenAt: number;
}

export function devicesOf(base: Base) {
  const { sql } = base;
  const table = tableOf<Device>(base, 'devices', { id: 'plain', name: 'plain', tokenHash: 'plain', pageKey: 'sealed', createdAt: 'plain', seenAt: 'plain' });
  return {
    add: (device: Device): void => table.add(device),
    change: (id: string, part: Partial<Pick<Device, 'name' | 'seenAt' | 'pageKey'>>): boolean => table.change(id, part),
    byTokenHash(tokenHash: string): Device | null {
      const row = sql('SELECT * FROM devices WHERE token_hash = ?').get(tokenHash);
      return row ? table.read(row) : null;
    },
    list(): Device[] {
      return sql('SELECT * FROM devices ORDER BY seen_at DESC').all().map(table.read);
    },
    /** Its push subscriptions go with it. */
    remove(id: string): boolean {
      return sql('DELETE FROM devices WHERE id = ?').run(id).changes === 1n;
    },
  };
}

/** What a browser gives when it agrees to be rung. */
export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function pushSubscriptionsOf({ sql, seal }: Base) {
  return {
    add(deviceId: string, { endpoint, keys }: PushSubscription, at: number): void {
      sql('INSERT OR REPLACE INTO push_subscriptions (endpoint, device_id, keys, at) VALUES (?, ?, ?, ?)').run(endpoint, deviceId, seal.close(JSON.stringify(keys)), at);
    },
    list(): (PushSubscription & { deviceId: string })[] {
      return sql('SELECT * FROM push_subscriptions ORDER BY at').all().flatMap((row) => {
        // Where its key is lost the page of that device writes it anew when it opens.
        const keys = seal.open(row.keys as string);
        return keys === null ? [] : [{ endpoint: row.endpoint as string, keys: JSON.parse(keys), deviceId: row.device_id as string }];
      });
    },
    remove(endpoint: string): boolean {
      return sql('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint).changes === 1n;
    },
  };
}
