import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { newId } from '../../protocol/ids.ts';
import { Refusal } from '../refusal.ts';
import type { Copies } from './copies.ts';

/** Reading and writing one text of an agent. Everything here is done in one go, so two writes of ours never mix. */

export interface Held {
  /** With plain line ends; empty when there is no file. */
  text: string;
  /** Null: there is no file. */
  version: string | null;
  isCrlf: boolean;
  hasMark: boolean;
}

const mostBytes = 8 * 1024 * 1024;
export const versionOf = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);

function bytesOf(real: string): Buffer | null {
  const stat = statSync(real, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Refusal(409, 'not-text', 'This is no file.');
  if (stat.size > mostBytes) throw new Refusal(413, 'too-long', 'This file is too long to be changed here.');
  return readFileSync(real);
}

export function hold(real: string): Held {
  const bytes = bytesOf(real);
  if (!bytes) return { text: '', version: null, isCrlf: false, hasMark: false };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Refusal(409, 'not-text', 'This file is no text in UTF-8.');
  }
  const hasMark = text.startsWith('\ufeff');
  if (hasMark) text = text.slice(1);
  // Only where every line ends so: a mixed file stays as it is, sign for sign.
  const isCrlf = text.includes('\r\n') && !/(?<!\r)\n/.test(text);
  return { text: isCrlf ? text.replaceAll('\r\n', '\n') : text, version: versionOf(bytes), isCrlf, hasMark };
}

export const changed = () => new Refusal(409, 'changed', 'Somebody else has changed this meanwhile. Nothing was written.');

/** Written beside and renamed, so that an agent never reads half of it. Gives back the new version. */
export function write(copies: Copies, real: string, held: Held, next: string, mode: number): string {
  const before = bytesOf(real);
  if ((before && versionOf(before)) !== held.version) throw changed();
  const text = held.isCrlf ? next.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : next;
  const bytes = Buffer.from((held.hasMark ? '\ufeff' : '') + text);
  const version = versionOf(bytes);
  if (version === held.version) return version;
  const settle = before ? copies.beforeChange(real, held.version!) : null;
  mkdirSync(path.dirname(real), { recursive: true });
  const fresh = path.join(path.dirname(real), `.${path.basename(real)}.${newId()}`);
  const rights = before ? statSync(real).mode & 0o7777 : mode;
  try {
    writeFileSync(fresh, bytes, { mode: 0o600, flag: 'wx' });
    chmodSync(fresh, rights);
    renameSync(fresh, real);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw error;
  }
  settle?.(version);
  return version;
}
