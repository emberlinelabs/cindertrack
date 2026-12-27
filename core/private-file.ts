import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { newId } from '../protocol/ids.ts';

/** A new file renamed over the old one: writing into one that was there would keep its wider rights, and could stop half-way. */
export function writePrivateText(file: string, text: string): void {
  const fresh = `${file}.${newId()}`;
  try {
    writeFileSync(fresh, text, { mode: 0o600, flag: 'wx' });
    renameSync(fresh, file);
  } catch (error) {
    // On a full disk an empty one is left, and another with each new try.
    rmSync(fresh, { force: true });
    throw error;
  }
}
export const writePrivate = (file: string, value: unknown): void => writePrivateText(file, JSON.stringify(value));
