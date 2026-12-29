import type { Stats } from 'node:fs';
import { constants, lstat, open, readlink, realpath, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { chatFolderIn, ownFolders } from '../closed.ts';
import { Refusal } from '../refusal.ts';

/** A folder a person works in, by its real place: a project's, a goal's own, or the one a chat was given. */
export type Room = string;

export interface Place {
  room: Room;
  /** From the room, with "/" and spelled as on the disk; the whole path when it lies outside. */
  path: string;
  /** Without any link in it. */
  real: string;
  /** The room, or the folder outside it that may be read. */
  base: string;
  /** May be read and never changed. */
  outside: boolean;
}

export type Places = ReturnType<typeof createPlaces>;

const versionControl = new Set(['.git', '.svn', '.hg']);
export const isVersionControl = (name: string) => versionControl.has(name.toLowerCase());

/** The own folders of chats and goals lie in our data, each for whoever works in it. */
export const isOwnFolder = (data: string, room: Room) => ownFolders.some((name) => !['', null].includes(within(path.join(data, name), room)));

/**
 * The one way from a path somebody names to a file. `closed` is our own data folder, `readable` are folders outside a room that may be
 * read: of other projects, and those for temporary files, where agents keep what their commands said. `isOpen`: whether the folder of a chat in
 * our data may be read; left out, none may.
 */
export function createPlaces({ closed, readable, isOpen = () => false }: { closed: string; readable(): string[]; isOpen?(chatFolder: string): boolean }) {
  /** Null: outside of everything. `asked`: what a refusal names. */
  async function placeOf(room: Room, real: string, asked: string): Promise<Place | null> {
    const data = await realpath(closed).catch(() => closed);
    const own = within(room, real);
    if (within(data, real) !== null && (own === null || !isOwnFolder(data, room))) {
      const chatFolder = chatFolderIn(data, real);
      if (chatFolder === null || !isOpen(chatFolder)) throw ownData(asked);
      // From the folder above on: the agent may put a link in the place of its own.
      return seen({ room, path: real, real, base: path.dirname(chatFolder), outside: true });
    }
    if (own !== null) return seen({ room, path: own.split(path.sep).join('/'), real, base: room, outside: false });
    for (const folder of readable()) {
      const base = await realpath(folder).catch(() => folder);
      if (within(base, real) !== null) return seen({ room, path: real, real, base, outside: true });
    }
    return null;
  }

  function seen(place: Place): Place {
    if (within(place.base, place.real)!.split(path.sep).some(isVersionControl)) throw new Refusal(403, 'closed', `${place.path} belongs to version control and is not opened here. You can look at it in a terminal.`);
    return place;
  }

  /** Where this leads, links followed, there or not. */
  async function at(room: Room, asked: string): Promise<Place> {
    let wanted = resolve(room, asked);
    // Agents write "~/" as a shell reads it. A file of the project that lies in a folder called "~" goes first.
    if (asked.startsWith('~/') && !(await lstat(wanted).catch(() => null))) wanted = resolve(homedir(), `.${asked.slice(1)}`);
    const real = await realpath(wanted).catch(async (error) => {
      // Whether something exists outside is told to nobody.
      if (!(await placeOf(room, await realOfNearest(wanted), asked))) throw outside(asked);
      throw refusalOf(error, asked);
    });
    const place = await placeOf(room, real, asked);
    if (!place) throw outside(asked);
    return place;
  }

  async function slot(room: Room, asked: string): Promise<Place> {
    const wanted = resolve(room, asked);
    if (wanted === room) throw wholeProject();
    const folder = await at(room, path.dirname(wanted));
    if (folder.outside) throw outside(asked);
    let real = path.join(folder.real, path.basename(wanted));
    const there = await lstat(real).catch(() => null);
    // The disk's own spelling; of a link this would be where it leads.
    if (there && !there.isSymbolicLink()) real = await realpath(real);
    if (real === room) throw wholeProject();
    const place = await placeOf(room, real, asked);
    if (!place || place.outside) throw outside(asked);
    return place;
  }

  /**
   * Does `work` on a place and makes sure that no folder on the way was swapped for a link meanwhile: a swap leaves a new change time on
   * the folder it happens in, and nobody can set that back. `undo` gets what `work` gave when it does not count.
   */
  async function still<T>(place: Place, work: () => Promise<T>, undo?: (made: T) => Promise<unknown>): Promise<T> {
    for (let tries = 0; tries < 20; tries++) {
      const before = await wayTo(place);
      // A file made or taken away beside it leaves the same trace: then once more.
      if (before === null) continue;
      const made = await work();
      if (before === (await wayTo(place))) return made;
      await undo?.(made);
    }
    throw moved();
  }

  /** The folder a thing lies in or shall lie in, and for certain still the one it was: the last look before something is moved. */
  async function folderOf({ room, real }: Place): Promise<Place> {
    const folder = await at(room, path.dirname(real));
    if (folder.outside) throw outside(path.basename(real));
    if (folder.real !== path.dirname(real)) throw moved();
    return folder;
  }

  return {
    async room(folder: string): Promise<Room> {
      return realpath(folder).catch((error) => {
        throw refusalOf(error, folder);
      });
    },
    at,
    /** The thing of this name itself, also a link or nothing yet; never outside. For whatever makes, moves or deletes. */
    slot,
    folderOf,
    still,
    /** Opens a file, for certain the one that is meant. */
    async open(place: Place, flags: number = constants.O_RDONLY): Promise<{ handle: FileHandle; stats: Stats }> {
      const opened = await still(place, () => openFile(place, flags), ({ handle }) => handle.close());
      // A swap there and back within one tick of a coarse clock leaves no trace, but Linux knows where an opened file lies.
      if (process.platform === 'linux' && (await readlink(`/proc/self/fd/${opened.handle.fd}`)) !== place.real) {
        await opened.handle.close();
        throw moved();
      }
      return opened;
    },
  };
}

/** The folders from the base to this place as they are now, null when one changed while they were read. The place itself is no link. */
async function wayTo({ base, real }: Place): Promise<string | null> {
  const parts = (within(base, real) ?? '').split(path.sep).filter(Boolean);
  const folders = parts.map((_, index) => path.join(base, ...parts.slice(0, index)));
  const look = async (folder: string) => {
    const { dev, ino, ctimeNs } = await lstat(folder, { bigint: true });
    return `${dev} ${ino} ${ctimeNs}`;
  };
  try {
    const down: string[] = [];
    for (const [index, folder] of folders.entries()) {
      down.push(await look(folder));
      if ((await lstat(path.join(folder, parts[index]!))).isSymbolicLink()) throw moved();
    }
    // Back up again: each folder was held by the one above it all the while.
    for (const [index, folder] of [...folders.entries()].toReversed()) if ((await look(folder)) !== down[index]) return null;
    return down.join();
  } catch (error) {
    throw refusalOf(error, path.basename(real));
  }
}

async function openFile(place: Place, flags: number): Promise<{ handle: FileHandle; stats: Stats }> {
  try {
    // Before opening: a pipe would wait for ever, and a device may act on it.
    if (!(await lstat(place.real)).isFile()) throw notAFile(place);
    // Windows knows neither flag. Without waiting: a pipe may have come since.
    const handle = await open(place.real, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) throw notAFile(place);
      return { handle, stats };
    } catch (error) {
      await handle.close();
      throw error;
    }
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === 'ELOOP' ? moved() : refusalOf(error, place.path);
  }
}

function resolve(room: Room, asked: string): string {
  if (asked.includes('\0')) throw new Refusal(400, 'bad-name', 'A name cannot hold a zero byte.');
  return path.resolve(room, asked);
}

/** The way from a folder to what lies in it, '' for itself, null when it does not. */
export function within(folder: string, real: string): string | null {
  const way = path.relative(folder, real);
  return way === '..' || way.startsWith(`..${path.sep}`) || path.isAbsolute(way) ? null : way;
}

async function realOfNearest(wanted: string): Promise<string> {
  let there = wanted;
  while (path.dirname(there) !== there) {
    there = path.dirname(there);
    const real = await realpath(there).catch(() => null);
    if (real) return real;
  }
  return there;
}

const outside = (asked: string) => new Refusal(403, 'outside', `${asked} lies outside this project.`);
const ownData = (asked: string) => new Refusal(403, 'closed', `${asked} belongs to CinderTrack itself and is not opened here. If an agent made it for you, ask for a copy in the project.`);
const moved = () => new Refusal(409, 'moved', 'Something else was put in its place just now. Look again.');
const wholeProject = () => new Refusal(400, 'whole-project', "The project's own folder cannot be changed from here.");
const notAFile = ({ path: name }: Place) => new Refusal(400, 'not-a-file', `${name} is not a file that can be opened.`);

const words: Record<string, [status: number, code: string, text: string]> = {
  ENOENT: [404, 'gone', '{name} is not there (any more).'],
  ENOTDIR: [404, 'gone', '{name} is not there (any more).'],
  ELOOP: [404, 'gone', '{name} is a link that leads round in a circle.'],
  EACCES: [403, 'no-permission', '{name} may not be opened or changed by this user.'],
  EPERM: [403, 'no-permission', '{name} may not be opened or changed by this user.'],
  EROFS: [403, 'no-permission', '{name} lies on a disk that can only be read.'],
  EEXIST: [409, 'exists', '{name} is there already.'],
  ENOTEMPTY: [409, 'exists', '{name} is there already.'],
  EISDIR: [400, 'not-a-file', '{name} is a folder.'],
  ENAMETOOLONG: [400, 'bad-name', '{name} is too long a name for this disk.'],
  EILSEQ: [400, 'bad-name', '{name} is not a name this disk can hold.'],
  EINVAL: [400, 'bad-name', '{name} is not a name this disk can hold.'],
  ENOSPC: [507, 'disk-full', '{name} does not fit: the disk is full.'],
  EDQUOT: [507, 'disk-full', '{name} does not fit: the disk is full.'],
};

/** What the system refused, in words; anything else stays the error it is. */
export function refusalOf(error: unknown, name: string): unknown {
  const known = words[(error as NodeJS.ErrnoException)?.code ?? ''];
  return !(error instanceof Refusal) && known ? new Refusal(known[0], known[1], known[2].replace('{name}', () => name)) : error;
}
