import type { Dirent } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import type { Entry, Folder, Kind, Link } from '../../protocol/files.ts';
import { git, RunError, type RunOptions } from '../git/run.ts';
import { Refusal } from '../refusal.ts';
import { isVersionControl, refusalOf, type Place, type Places, type Room } from './places.ts';

/** What counts as ignored where no Git can be asked. */
export const wellKnown = new Set(['node_modules', 'bower_components', 'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', '.next', '.turbo', '.gradle']);

/** A file of ours that is not finished yet stands beside the one it is for. */
export const unfinished = '.cindertrack-';

const names = new Intl.Collator('en', { numeric: true });
export const byName = (a: string, b: string) => names.compare(a, b) || (a < b ? -1 : Number(a > b));

export async function listFolder(places: Places, place: Place, { from = 0, most = 2000 } = {}): Promise<Folder> {
  const found = await places.still(place, () => entriesIn(place));
  const shown = found.filter(({ name }) => !isVersionControl(name) && !name.startsWith(unfinished));
  const inside = (name: string) => (place.path ? `${place.path}/${name}` : name);

  const links = new Map<string, Pick<Entry, 'kind' | 'link'>>();
  await Promise.all(shown.filter((entry) => entry.isSymbolicLink()).map(async ({ name }) => links.set(name, await follow(places, place.room, inside(name), path.join(place.real, name)))));
  const kindOf = (entry: Dirent): Kind => links.get(entry.name)?.kind ?? (entry.isDirectory() ? 'folder' : entry.isFile() ? 'file' : 'other');

  const lines = shown.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
  const part = firstOf(lines, from + most, (a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || byName(a.name, b.name)).slice(from);
  const ignored = await ignoredIn(place, part.map(({ name }) => asGit(name)));
  return {
    path: place.path,
    count: shown.length,
    entries: part.map(({ name, kind }) => ({ name, path: inside(name), kind, ignored: ignored.has(asGit(name)), link: links.get(name)?.link ?? null })),
  };
}

async function entriesIn({ real, path: name }: Place): Promise<Dirent[]> {
  return readdir(real, { withFileTypes: true }).catch((error) => {
    throw error.code === 'ENOTDIR' ? new Refusal(400, 'not-a-folder', `${name} is not a folder.`) : refusalOf(error, name || 'The project');
  });
}

async function follow(places: Places, room: Room, name: string, real: string): Promise<{ kind: Kind; link: Link }> {
  const to = await readlink(real).catch(() => '');
  try {
    const place = await places.at(room, name);
    const stats = await lstat(place.real);
    if (!place.outside) return { kind: stats.isDirectory() ? 'folder' : stats.isFile() ? 'file' : 'other', link: { to, opens: true } };
  } catch {
    // It leads nowhere or to where nobody may go: shown, and not opened.
  }
  return { kind: 'other', link: { to, opens: false } };
}

/** The first `count` in order, without sorting all the others. */
export function firstOf<T>(all: T[], count: number, compare: (a: T, b: T) => number): T[] {
  if (count === 0) return [];
  if (all.length <= 2 * count) return all.toSorted(compare).slice(0, count);
  let best: T[] = [];
  let last: T | undefined;
  for (const one of all) {
    if (last !== undefined && compare(one, last) >= 0) continue;
    best.push(one);
    if (best.length < 2 * count) continue;
    best = best.sort(compare).slice(0, count);
    last = best[count - 1];
  }
  return best.sort(compare).slice(0, count);
}

/** On a Mac Git writes accents in one way, however the disk has them. */
const asGit = (name: string) => (process.platform === 'darwin' ? name.normalize('NFC') : name);

async function ignoredIn(place: Place, some: string[]): Promise<Set<string>> {
  if (some.length === 0) return new Set();
  // With "./" no name is taken for one of Git's own signs. 1: none of them is ignored.
  const said = await askGit(place.real, ['check-ignore', '-z', '--stdin'], { input: some.map((name) => `./${name}\0`).join(''), ok: [0, 1] });
  if (said !== null) return new Set(said.split('\0').map((name) => name.slice(2)));
  return new Set(place.path.split('/').some((name) => wellKnown.has(name)) ? some : some.filter((name) => wellKnown.has(name)));
}

/** What Git says, null when there is no Git or this is no folder of it. */
export async function askGit(folder: string, words: string[], options: RunOptions = {}): Promise<string | null> {
  try {
    // Nothing that a repository names in its settings is run because somebody looks at it.
    return String((await git(folder, ['-c', 'core.fsmonitor=false', ...words], { size: 256 * 1024 * 1024, ...options })).out);
  } catch (error) {
    if (error instanceof RunError) return null;
    throw error;
  }
}

/** All files under a folder with the way to them, links as they are. `enter` says which folders are looked into. */
export async function* walk(folder: string, enter: (name: string, way: string) => boolean = () => true): AsyncGenerator<string> {
  const ways = [''];
  // The array grows while it is gone through.
  for (const way of ways) {
    const entries = await readdir(path.join(folder, way), { withFileTypes: true }).catch((): Dirent[] => []);
    for (const entry of entries) {
      const inside = way ? `${way}/${entry.name}` : entry.name;
      if (!entry.isDirectory()) yield inside;
      else if (enter(entry.name, inside)) ways.push(inside);
    }
  }
}

const mostCounted = 50_000;

/** Of the thing itself: of a link its own size and time, and where it leads. */
export async function detailsOf(places: Places, room: Room, asked: string) {
  const place = await places.at(room, asked).then(
    // The room itself has no slot, and nothing outside has one.
    (found) => (found.outside || found.path === '' ? found : places.slot(room, asked)),
    () => places.slot(room, asked),
  );
  const stats = await lstat(place.real);
  const isLink = stats.isSymbolicLink();
  const { kind, link } = isLink ? await follow(places, room, place.path, place.real) : { kind: stats.isDirectory() ? 'folder' as const : stats.isFile() ? 'file' as const : 'other' as const, link: null };
  let count = 0;
  if (stats.isDirectory()) for await (const _ of walk(place.real)) if (++count > mostCounted) break;
  return {
    path: place.path,
    kind,
    link,
    size: stats.size,
    changedAt: stats.mtimeMs,
    /** Before a folder is deleted a person hears how many files go with it. */
    files: stats.isDirectory() ? { count: Math.min(count, mostCounted), more: count > mostCounted } : null,
  };
}
