import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { Refused } from '../goals/states.ts';

const isWithin = (folder: string, file: string) => {
  const way = path.relative(folder, file);
  return way === '' || (way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way));
};

/** The full path of a file of the project. Refused is what lies outside it, also by way of a link. */
export function inside(folder: string, given: string): string {
  const file = path.resolve(folder, given);
  const outside = () => new Refused('surface-outside', `"${given.slice(0, 200)}" is outside the project. Only files within it can be named.`);
  if (given.includes('\0') || !isWithin(path.resolve(folder), file)) throw outside();
  let home;
  try {
    home = realpathSync(folder);
  } catch {
    throw new Refused('surface-outside', `The folder ${folder} is gone.`);
  }
  // What is not there yet is judged by the folder it would be in.
  for (let there = file; ; there = path.dirname(there)) {
    let real;
    try {
      real = realpathSync(there);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && there !== path.dirname(there)) continue;
      throw outside();
    }
    if (!isWithin(home, real)) throw outside();
    return file;
  }
}

/** The text of a file, at most the last `most` bytes of it. Null: there is none. */
export function endOf(file: string, most: number): { text: string; isWhole: boolean } | null {
  let handle;
  try {
    handle = openSync(file, 'r');
    const { size } = fstatSync(handle);
    const from = Math.max(0, size - most);
    const bytes = Buffer.alloc(size - from);
    const got = readSync(handle, bytes, 0, bytes.length, from);
    const start = from === 0 ? 0 : bytes.findIndex((byte) => (byte & 0xc0) !== 0x80);
    return { text: bytes.toString('utf8', start, got), isWhole: from === 0 };
  } catch {
    return null;
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}
