import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, openSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { sealAll, type Seal } from './seal.ts';

/** Before an update changes the shape of the database, it is copied beside it, named by the steps it has been through: with it one can go back. */
export const copyOf = (file: string, version: number): string => `${file.replace(/\.db$/, '')}-v${version}.db`;

const kept = 2;

export function copiesOf(file: string): string[] {
  const [folder, start] = [path.dirname(file), path.basename(file, '.db')];
  return readdirSync(folder)
    .filter((name) => name.startsWith(`${start}-v`) && /^\d+\.db$/.test(name.slice(start.length + 2)))
    .map((name) => path.join(folder, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

/** Throws when it cannot be made; the database is as it was then. In the copy keys and tokens are sealed, whatever the database had. */
export function copyBefore(db: DatabaseSync, file: string, version: number, seal: Seal): void {
  const copy = copyOf(file, version);
  const fresh = `${copy}.new`;
  try {
    // One that a kill has left half done.
    rmSync(fresh, { force: true });
    // Trying it would fill the disk to the brim for a moment, under agents that work.
    const { bavail, bsize } = statfsSync(path.dirname(file));
    if (bavail * bsize < megabytes(file) * 1e6) throw new Error('the disk has too little room');
    // SQLite writes into an empty file, but gives one it makes itself the rights of everybody.
    const made = openSync(fresh, 'wx', 0o600);
    try {
      db.prepare('VACUUM INTO ?').run(fresh);
      sealCopy(fresh, seal);
      fsyncSync(made);
    } finally {
      closeSync(made);
    }
    renameSync(fresh, copy);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw new Error(`This version of CinderTrack changes the shape of its data, and first makes a copy of it, ${copy}. That did not work: ${(error as Error).message}. Nothing was changed. Make room on the disk, about ${megabytes(file)} MB, and start again.`);
  }
  for (const old of copiesOf(file).slice(kept)) rmSync(old, { force: true });
}

function sealCopy(file: string, seal: Seal): void {
  const db = new DatabaseSync(file);
  try {
    // Without a journal beside it, which would hold the plain letters once more.
    db.exec('PRAGMA journal_mode = MEMORY');
    if (sealAll(db, seal)) db.exec('VACUUM');
  } finally {
    db.close();
  }
}

const megabytes = (file: string) => Math.ceil([file, `${file}-wal`].reduce((bytes, one) => bytes + (existsSync(one) ? statSync(one).size : 0), 0) / 1e6);

/** The newest copy that a CinderTrack with so many steps can work with: that of before the last update which left it behind. */
export const copyFor = (file: string, known: number): string | undefined => copiesOf(file).find((copy) => canRead(copy, known));

/** Whether a newer version has given the database a shape that this one cannot read, and there is a copy that can take its place; or that was begun and cut off. */
export const needsBack = (file: string, known: number): boolean => existsSync(waitingFor(file)) || (existsSync(file) && !canRead(file, known) && copyFor(file, known) !== undefined);

/**
 * Puts that copy in the place of the database, and what came since aside in `cindertrack-newer.db`. Nobody may have the database open. It can be cut
 * off anywhere: once the copy lies there whole, only names are changed, and the next call goes on with that. True: so it was.
 */
export function putBack(file: string, known: number): boolean {
  if (!needsBack(file, known)) return false;
  const [waiting, aside] = [waitingFor(file), `${file.replace(/\.db$/, '')}-newer.db`];
  const sides = ['-wal', '-shm', ''];
  if (!existsSync(waiting)) {
    const fresh = `${waiting}.new`;
    rmSync(fresh, { force: true });
    copyFileSync(copyFor(file, known)!, fresh);
    chmodSync(fresh, 0o600);
    const made = openSync(fresh, 'r+');
    try {
      fsyncSync(made);
    } finally {
      closeSync(made);
    }
    // Of an earlier time.
    for (const side of sides) rmSync(`${aside}${side}`, { force: true });
    renameSync(fresh, waiting);
  }
  for (const side of sides) if (existsSync(`${file}${side}`)) renameSync(`${file}${side}`, `${aside}${side}`);
  renameSync(waiting, file);
  return true;
}
const waitingFor = (file: string) => `${file.replace(/\.db$/, '')}-back.db`;

/** Whether a CinderTrack that knows so many steps can work with this file. 0: it was written before files said so. */
export function isReadable(db: DatabaseSync, known: number): boolean {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const { application_id: from } = db.prepare('PRAGMA application_id').get() as { application_id: number };
  return version <= known || (from > 0 && from <= known);
}
function canRead(file: string, known: number): boolean {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return isReadable(db, known);
  } finally {
    db.close();
  }
}
