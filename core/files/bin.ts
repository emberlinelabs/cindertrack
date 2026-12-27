import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../../protocol/ids.ts';
import { Refusal } from '../refusal.ts';
import type { Place, Places, Room } from './places.ts';
import { put, type OnExists, type Writer } from './write.ts';

/** What lies in our bin, by the place it had. */
interface Note {
  room: Room;
  path: string;
  at: number;
}

const keptFor = 30 * 24 * 60 * 60 * 1000;

export type Bin = ReturnType<typeof createBin>;

/** The way back from deleting: the system's bin, or a folder of ours that keeps things 30 days. */
export function createBin(parts: { places: Places; writer: Writer; folder: string; system?: (real: string) => Promise<boolean>; now?: () => number }) {
  const { places, writer, folder, system = toSystemBin, now = Date.now } = parts;
  const thing = (id: string) => path.join(folder, id, 'thing');

  async function noteOf(id: string): Promise<Note | null> {
    if (!/^[a-z0-9]{12}$/.test(id) || !(await lstat(thing(id)).catch(() => null))) return null;
    // One that was cut off while it was written costs only its own thing.
    return readFile(path.join(folder, id, 'note.json'), 'utf8').then(JSON.parse).catch(() => null);
  }
  const ids = () => readdir(folder).catch((): string[] => []);

  async function clear(): Promise<void> {
    for (const id of await ids()) {
      const made = await lstat(path.join(folder, id)).catch(() => null);
      const at = (await noteOf(id))?.at ?? made?.mtimeMs ?? 0;
      if (at < now() - keptFor) await rm(path.join(folder, id), { recursive: true, force: true });
    }
  }

  return {
    /** `id`: to bring it back with; what went into the system's bin is brought back there. */
    async put(room: Room, asked: string): Promise<{ where: 'system' | 'ours'; id: string | null }> {
      const place = await places.slot(room, asked);
      const stats = await lstat(place.real);
      await places.folderOf(place);
      // The system's program could follow a link, and take what lies elsewhere.
      if (!stats.isSymbolicLink() && (await system(place.real).catch(() => false)) && !(await lstat(place.real).catch(() => null))) return { where: 'system', id: null };

      await clear();
      const id = newId();
      await mkdir(path.join(folder, id), { recursive: true, mode: 0o700 });
      try {
        // Before the thing itself: without a note nobody would find it again.
        await writeFile(path.join(folder, id, 'note.json'), JSON.stringify({ room, path: place.path, at: now() } satisfies Note), { mode: 0o600 });
        await put(place.real, thing(id));
      } catch (error) {
        await rm(path.join(folder, id), { recursive: true, force: true });
        throw error;
      }
      return { where: 'ours', id };
    },

    async list(room: Room): Promise<{ id: string; path: string; at: number }[]> {
      const found = [];
      for (const id of await ids()) {
        const note = await noteOf(id);
        if (note?.room === room) found.push({ id, path: note.path, at: note.at });
      }
      return found.sort((a, b) => b.at - a.at);
    },

    async restore(room: Room, id: string, exists: Exclude<OnExists, 'replace'> = 'refuse'): Promise<Place> {
      const note = await noteOf(id);
      if (note?.room !== room) throw new Refusal(404, 'gone', 'This is not in the bin any more.');
      await writer.makeWay(room, note.path);
      const place = await writer.settle(thing(id), await places.slot(room, note.path), path.basename(note.path), exists);
      await rm(path.join(folder, id), { recursive: true, force: true });
      return place;
    },

    clear,
  };
}

// shortcut: on Windows and older Macs everything goes into our own bin; their own needs a script of theirs, when somebody misses it.
export function toSystemBin(real: string): Promise<boolean> {
  const [program, ...words] = { darwin: ['/usr/bin/trash'], linux: ['gio', 'trash', '--'] }[process.platform as string] ?? [];
  if (!program) return Promise.resolve(false);
  return new Promise((resolve) => execFile(program, [...words, real], (error) => resolve(!error)));
}
