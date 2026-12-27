import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

/**
 * What the core has to read again, such as keys in the environment of an agent, stands sealed in the database: whoever gets hold of the
 * database alone, in a copy, a backup or a synced folder, cannot read it. The key lies in a file beside it (SECURITY.md).
 */
export interface Seal {
  close(text: string): string;
  /** Null: it was sealed with a key that is not here any more. What was never sealed comes back as it is. */
  open(text: string): string | null;
}

const mark = 'sealed:1:';
const [nonceBytes, tagBytes] = [12, 16];

export function sealWith(key: Buffer): Seal {
  return {
    close(text) {
      const nonce = randomBytes(nonceBytes);
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagBytes });
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return mark + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(text) {
      if (!text.startsWith(mark)) return text;
      const all = Buffer.from(text.slice(mark.length), 'base64url');
      try {
        const cipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, nonceBytes), { authTagLength: tagBytes });
        cipher.setAuthTag(all.subarray(nonceBytes, nonceBytes + tagBytes));
        return Buffer.concat([cipher.update(all.subarray(nonceBytes + tagBytes)), cipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/** The key of this database; made when there is none. Written down, and on the disk, before anything is sealed with it. */
export function keyBeside(file: string): Buffer {
  const place = `${file.replace(/\.db$/, '')}.key`;
  try {
    const key = Buffer.from(readFileSync(place, 'utf8').trim(), 'base64url');
    if (key.length === 32) return key;
    // Cut off or written over: no key any more, but the person may know better.
    renameSync(place, `${place}.broken`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const key = randomBytes(32);
  const fresh = `${place}.new`;
  const made = openSync(fresh, 'w', 0o600);
  try {
    writeSync(made, `${key.toString('base64url')}\n`);
    fsyncSync(made);
  } finally {
    closeSync(made);
  }
  renameSync(fresh, place);
  return key;
}

/** Rows whose `value` holds an environment. */
export const environmentRows = `SELECT scope, name, value FROM settings WHERE name = 'environment' OR name LIKE 'start-with:%'`;
const columns = [['devices', 'page_key'], ['schedules', 'secret'], ['push_subscriptions', 'keys']] as const;

/** Seals what an older version wrote in plain letters, in a file of any age. True: there was some. */
export function sealAll(db: DatabaseSync, seal: Seal): boolean {
  let some = false;
  const isPlain = (text: unknown): text is string => typeof text === 'string' && !text.startsWith(mark);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { scope, name, value } of db.prepare(environmentRows).all()) {
      const kept = JSON.parse(value as string) as { env?: Record<string, unknown> };
      if (!Object.values(kept.env ?? {}).some(isPlain)) continue;
      const env = Object.fromEntries(Object.entries(kept.env!).map(([key, text]) => [key, isPlain(text) ? seal.close(text) : text]));
      db.prepare('UPDATE settings SET value = ? WHERE scope = ? AND name = ?').run(JSON.stringify({ ...kept, env }), scope!, name!);
      some = true;
    }
    for (const [table, column] of columns) {
      // The file may be older than the column.
      if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column)) continue;
      for (const { rowid, text } of db.prepare(`SELECT rowid, ${column} AS text FROM ${table}`).all()) {
        if (!isPlain(text)) continue;
        db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`).run(seal.close(text), rowid!);
        some = true;
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
  return some;
}
