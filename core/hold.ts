import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { writePrivate } from './private-file.ts';

/** Kept here, because a lock that nobody refers to is cleared away, and lets go. */
const held = new Set<DatabaseSync>();

/** Another core works with the folder. */
export class Held extends Error {}

/**
 * Makes the data folder this process's own, before anything in it is opened, and gives back what lets go of it. It is a lock of SQLite's on an
 * empty file: the system takes it away when the process dies, in whatever way and on every system, so what a crashed core left is in nobody's
 * way. `wait`: so many milliseconds for one that is just ending.
 */
export function holdHome(home: string, address: string, wait: number): () => void {
  const file = path.join(home, 'core.lock');
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    // Never opened when it is there: to close it would take away the lock this process may have on it.
    if (!existsSync(file)) writeFileSync(file, '', { mode: 0o600, flag: 'wx' });
  } catch (error) {
    // Another one may have made it in the same moment.
    if (!existsSync(file)) throw new Error(`CinderTrack cannot write its data folder ${home}: ${(error as Error).message}. Make it writable, or name another one with CINDERTRACK_HOME.`);
  }
  const lock = new DatabaseSync(file, { timeout: wait });
  try {
    lock.exec('PRAGMA journal_mode = MEMORY; BEGIN IMMEDIATE');
  } catch (error) {
    lock.close();
    // 5 is SQLITE_BUSY; anything else is trouble of another kind.
    if ((error as { errcode?: number }).errcode !== 5) throw error;
    throw new Held(`Another CinderTrack already works with the data in ${home}: ${holderOf(home)}. Open that one, or end it first.`);
  }
  held.add(lock);
  // Beside the lock, for who comes too late. On a full disk the folder is held all the same.
  try {
    writePrivate(path.join(home, 'core.json'), { pid: process.pid, address });
  } catch (error) {
    console.error('Which process works with the data could not be written down:', error);
  }
  return () => {
    if (held.delete(lock)) lock.close();
  };
}

/** Whether a core works with this folder now, whatever its files say. Never to be asked by the process that holds it: that would let go. */
export function isHeld(home: string): boolean {
  const file = path.join(home, 'core.lock');
  if (!existsSync(file)) return false;
  const lock = new DatabaseSync(file, { timeout: 0 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    return false;
  } catch (error) {
    if ((error as { errcode?: number }).errcode !== 5) throw error;
    return true;
  } finally {
    lock.close();
  }
}

export function holderOf(home: string): string {
  try {
    const { pid, address } = JSON.parse(readFileSync(path.join(home, 'core.json'), 'utf8'));
    return `process ${pid}, at ${address}`;
  } catch {
    return 'a process that has not said which';
  }
}
