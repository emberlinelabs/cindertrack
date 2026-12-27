import { constants, copyFile, cp, link, lstat, mkdir, open, rename, rm, rmdir, stat, unlink, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { Encoding, Version } from '../../protocol/files.ts';
import { newId } from '../../protocol/ids.ts';
import { piecesOf } from '../pieces.ts';
import { Refusal } from '../refusal.ts';
import { encode } from './encoding.ts';
import { unfinished } from './list.ts';
import { within, type Place, type Places, type Room } from './places.ts';
import { hashOf, largestWhole, readAt } from './read.ts';

/** What to do with a file that has the name already. Only a file takes the place of a file. */
export type OnExists = 'refuse' | 'replace' | 'both';

export type Writer = ReturnType<typeof createWriter>;

export function createWriter(places: Places) {
  /** The last save of each file: two windows save one after the other, and the second hears of the first. */
  const saving = new Map<string, Promise<unknown>>();

  const { folderOf } = places;

  /** Something unfinished beside where it shall lie. Its name is nobody else's: it may be taken away again without a look. */
  async function makeBeside(folder: Place, work: (fresh: string) => Promise<unknown>): Promise<string> {
    const fresh = path.join(folder.real, `${unfinished}${newId()}`);
    const undo = () => rm(fresh, { recursive: true, force: true });
    try {
      await places.still(folder, () => work(fresh), undo);
      return fresh;
    } catch (error) {
      await undo();
      throw error;
    }
  }

  /** False: there is one already, and it stays whatever happens. */
  async function makeOne(place: Place): Promise<boolean> {
    const make = () =>
      mkdir(place.real).then(() => true, (error) => {
        if (error.code !== 'EEXIST') throw error;
        return false;
      });
    return places.still(await folderOf(place), make, async (isNew) => {
      // Only ours, and only as long as nobody has put anything into it.
      if (isNew) await rmdir(place.real).catch(() => {});
    });
  }

  /** Null: the file is another one than `hash` says, or became one meanwhile. */
  async function writeOver(place: Place, bytes: Buffer, hash: string): Promise<Version | null> {
    const { handle, stats } = await places.open(place, constants.O_RDWR);
    let before: Buffer;
    try {
      before = await readAt(handle, 0, stats.size);
      if (hashOf(before) !== hash) return null;
      if (before.equals(bytes)) return { time: stats.mtimeMs, size: stats.size, hash };
      if (stats.nlink > 1) return await writeInto(handle, bytes, before);
    } finally {
      await handle.close();
    }

    // A copy, not an empty file: it brings everything the system keeps beside the text, such as rights and marks.
    const fresh = await makeBeside(await folderOf(place), (file) => copyFile(place.real, file, constants.COPYFILE_EXCL));
    try {
      const written = await fill(fresh, bytes, stats);
      // The last look before it counts.
      const now = await places.still(place, () => stat(place.real));
      if (now.ino !== stats.ino || now.mtimeMs !== stats.mtimeMs || now.size !== stats.size) return null;
      await rename(fresh, place.real);
      return written;
    } catch (error) {
      await rm(fresh, { force: true });
      throw error;
    }
  }

  async function saveNow(room: Room, asked: string, bytes: Buffer, hash: string): Promise<Version> {
    // Twice: when it changed in the last moment, the second look tells whether to this very text.
    for (let tries = 0; tries < 2; tries++) {
      const place = await places.at(room, asked);
      if (place.outside) throw new Refusal(403, 'outside', `${asked} lies outside this project and can only be read.`);
      const written = await writeOver(place, bytes, hash);
      if (written) return written;
    }
    const { handle, stats } = await places.open(await places.at(room, asked));
    try {
      const version: Version = { time: stats.mtimeMs, size: stats.size, hash: hashOf(await readAt(handle, 0, stats.size)) };
      throw new Refusal(409, 'changed', `${asked} was changed since it was read. Nothing was written.`, { version });
    } finally {
      await handle.close();
    }
  }

  async function saveNew(room: Room, asked: string, bytes: Buffer): Promise<Version> {
    const place = await places.slot(room, asked);
    let version: Version;
    const fresh = await makeBeside(await folderOf(place), async (file) => {
      const handle = await open(file, 'wx');
      try {
        version = await write(handle, bytes);
      } finally {
        await handle.close();
      }
    });
    await settle(fresh, place, path.basename(place.real), 'refuse').finally(() => rm(fresh, { force: true }));
    return version!;
  }

  /** `from` goes to this name in the folder of `to`; gives the name it got. Until then nothing at either place is touched. */
  async function settle(from: string, to: Place, name: string, exists: OnExists): Promise<Place> {
    const folder = path.dirname(to.real);
    for (let number = 1; ; number++) {
      const { name: stem, ext } = path.parse(name);
      const real = path.join(folder, number === 1 ? name : `${stem} ${number}${ext}`);
      const there = await lstat(real).catch(() => null);
      if (there && exists === 'both') continue;
      if (there && !(exists === 'replace' && there.isFile() && (await lstat(from)).isFile())) throw isThere(to.path);
      try {
        await folderOf(to);
        await put(from, real, there !== null);
      } catch (error) {
        // Somebody took the name in this moment.
        if (exists === 'both' && (error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      return places.slot(to.room, real);
    }
  }

  async function both(room: Room, from: string, to: string) {
    const source = await places.slot(room, from);
    await lstat(source.real);
    const target = await places.slot(room, to);
    if (within(source.real, target.real)) throw new Refusal(400, 'into-itself', 'A folder cannot be put into itself.');
    return { source, target, name: path.basename(path.resolve(room, to)) };
  }

  return {
    /** `hash`: of the text that was read; null for a file that is not there yet or not any more. */
    async save(room: Room, asked: string, { text, encoding, hash }: { text: string; encoding: Exclude<Encoding, 'unknown'>; hash: string | null }): Promise<Version> {
      const bytes = encode(text, encoding);
      if (bytes.length > largestWhole) throw tooLarge(largestWhole);
      if (hash === null) return saveNew(room, asked, bytes);
      const { real } = await places.at(room, asked);
      const turn = (saving.get(real) ?? Promise.resolve()).catch(() => {}).then(() => saveNow(room, asked, bytes, hash));
      saving.set(real, turn);
      return turn.finally(() => {
        if (saving.get(real) === turn) saving.delete(real);
      });
    },

    async makeFolder(room: Room, asked: string): Promise<Place> {
      const place = await places.slot(room, asked);
      if (!(await makeOne(place))) throw isThere(asked);
      return place;
    },

    async move(room: Room, from: string, to: string, exists: OnExists = 'refuse'): Promise<Place> {
      const { source, target, name } = await both(room, from, to);
      await folderOf(source);
      // The same thing under another spelling, on a disk that takes both for one.
      if (source.real === target.real) {
        await rename(source.real, path.join(path.dirname(source.real), name));
        return places.slot(room, to);
      }
      return settle(source.real, target, name, exists);
    },

    async copy(room: Room, from: string, to: string, exists: OnExists = 'refuse'): Promise<Place> {
      const { source, target, name } = await both(room, from, to);
      const fresh = await makeBeside(await folderOf(target), (file) => copyAll(source.real, file));
      return settle(fresh, target, name, exists).finally(() => rm(fresh, { recursive: true, force: true }));
    },

    /** One file; folders on its way that are not there are made. */
    async upload(room: Room, asked: string, sent: Readable, { exists = 'refuse', most = Infinity }: { exists?: OnExists; most?: number }): Promise<Place> {
      await makeWay(room, asked);
      const place = await places.slot(room, asked);
      // Before the first byte is taken.
      if (exists === 'refuse' && (await lstat(place.real).catch(() => null))) throw isThere(asked);
      const fresh = await makeBeside(await folderOf(place), async (file) => (await open(file, 'wx')).close());
      try {
        const handle = await open(fresh, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          let size = 0;
          for await (const piece of piecesOf(sent)) {
            size += piece.length;
            if (size > most) throw tooLarge(most);
            await writeAll(handle, piece);
          }
        } finally {
          await handle.close();
        }
        return await settle(fresh, place, path.basename(path.resolve(room, asked)), exists);
      } catch (error) {
        await rm(fresh, { force: true });
        throw error;
      }
    },

    makeWay,
    settle,
  };

  /** The folders a new thing shall lie in, as far as they are missing. */
  async function makeWay(room: Room, asked: string): Promise<void> {
    const way = within(room, path.resolve(room, asked));
    if (way === null) throw new Refusal(403, 'outside', `${asked} lies outside this project.`);
    const parts = way.split(path.sep).slice(0, -1);
    for (const [index] of parts.entries()) await makeOne(await places.slot(room, parts.slice(0, index + 1).join(path.sep)));
  }
}

const isThere = (name: string) => new Refusal(409, 'exists', `${name} is there already.`);
const tooLarge = (most: number) => new Refusal(413, 'too-large', `That is over ${Math.floor(most / 1024 / 1024)} MB.`, { most });

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  for (let done = 0; done < bytes.length; ) done += (await handle.write(bytes, done)).bytesWritten;
}

async function write(handle: FileHandle, bytes: Buffer): Promise<Version> {
  await writeAll(handle, bytes);
  await handle.sync();
  const { mtimeMs, size } = await handle.stat();
  return { time: mtimeMs, size, hash: hashOf(bytes) };
}

async function fill(file: string, bytes: Buffer, { mode, uid, gid }: { mode: number; uid: number; gid: number }): Promise<Version> {
  const handle = await open(file, constants.O_RDWR | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0));
  try {
    const now = await handle.stat();
    // A file that belongs to somebody else would change hands: then rather nothing is written.
    if (now.uid !== uid || now.gid !== gid) await handle.chown(uid, gid);
    if (now.mode !== mode) await handle.chmod(mode);
    return await write(handle, bytes);
  } finally {
    await handle.close();
  }
}

/** Into the file itself, because it has more than one name and a new file would be only one of them. */
async function writeInto(handle: FileHandle, bytes: Buffer, before: Buffer): Promise<Version> {
  const put = async (text: Buffer) => {
    for (let done = 0; done < text.length; ) done += (await handle.write(text, done, text.length - done, done)).bytesWritten;
    await handle.truncate(text.length);
  };
  try {
    await put(bytes);
    await handle.sync();
  } catch (error) {
    await put(before);
    throw error;
  }
  const { mtimeMs, size } = await handle.stat();
  return { time: mtimeMs, size, hash: hashOf(bytes) };
}

/** Everything but pipes and the like, links as they are. */
async function copyAll(from: string, to: string): Promise<void> {
  const isCopied = async (file: string) => {
    const stats = await lstat(file);
    return stats.isFile() || stats.isDirectory() || stats.isSymbolicLink();
  };
  await cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, errorOnExist: true, force: false, filter: isCopied });
}

/** Moves without writing over anything, unless `replace` says so. */
export async function put(from: string, to: string, replace = false): Promise<void> {
  try {
    if (!replace && (await lstat(from)).isFile()) {
      // `rename` writes over a file that came in this moment; a second name does not.
      const isLinked = await link(from, to).then(() => true, (error) => {
        if (error.code === 'EEXIST' || error.code === 'EXDEV') throw error;
        // Not every disk knows second names, and not every file may have one.
        return false;
      });
      if (isLinked) {
        return await unlink(from).catch(async (error) => {
          await unlink(to);
          throw error;
        });
      }
    }
    if (!replace && (await lstat(to).catch(() => null))) throw Object.assign(new Error('is there'), { code: 'EEXIST' });
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    const fresh = path.join(path.dirname(to), `${unfinished}${newId()}`);
    try {
      await copyAll(from, fresh);
      await put(fresh, to, replace);
    } catch (failed) {
      await rm(fresh, { recursive: true, force: true });
      throw failed;
    }
    // Only now, when all of it is there.
    await rm(from, { recursive: true, force: true });
  }
}
