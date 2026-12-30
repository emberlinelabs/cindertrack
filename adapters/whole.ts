import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { Output } from '../protocol/events.ts';

const most = 64 * 1024 * 1024;
let folder: string | null = null;
let clean = (text: string) => text;

/** Where the whole of what is cut is kept. A runner has one chat, so there is one place; a core that only reads old chats has none. `hide` takes out what must not be written down. */
export function keepWholeIn(where: string | null, hide = clean): void {
  folder = where;
  clean = hide;
}

/** Puts to a text that was cut where all of it lies. `given` says what was cut out of `text`. */
export function withWhole(all: string, given: Pick<Output, 'text' | 'cut'>): Pick<Output, 'text' | 'cut' | 'whole'> {
  if (!given.cut || folder === null || all.length > most) return given;
  const whole = keptWhole(folder, clean(all));
  return whole ? { ...given, whole } : given;
}

/** Writes a text into this folder, and says where it lies. Null: it could not be written. */
export function keptWhole(folder: string, text: string): NonNullable<Output['whole']> | null {
  // Named after what is in it: an output that is told twice is kept once.
  const file = path.join(folder, `${createHash('sha256').update(text).digest('hex').slice(0, 32)}.txt`);
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${file}.new`, text, { mode: 0o600 });
      fs.renameSync(`${file}.new`, file);
    }
    return { path: file, bytes: Buffer.byteLength(text), lines: text.replace(/\n$/, '').split('\n').length };
  } catch (error) {
    // The disk is full: the beginning and the end are there all the same.
    console.error(error);
    return null;
  }
}
