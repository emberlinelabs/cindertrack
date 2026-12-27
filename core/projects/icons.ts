import type { Dirent } from 'node:fs';
import { constants, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectLine } from '../../protocol/wire.ts';
import { isVersionControl, within } from '../files/places.ts';

/**
 * Where a project keeps its own icon, the likeliest first: what a browser or a phone shows for it, and only then a logo, which is often
 * wide and full of words. A drawing before a picture; an `.ico` late, for it is mostly small and often the one of the framework.
 */
const names = [
  'favicon.svg', 'icon.svg', 'appicon.svg', 'apple-touch-icon.png', 'icon.png', 'appicon.png', 'favicon.png', 'icon.webp', 'favicon.webp', 'favicon.ico', 'icon.ico',
  'logo.svg', 'logo.png', 'logo.webp',
];
/** Of several with the same name the one in the first of these; '' is the folder itself. */
const folders = ['', 'public', 'static', 'app', 'src/app', 'assets', 'src/assets', 'resources', 'src-tauri/icons'];
/** In a repository, when it has none itself: these folders, then those in `apps` and `packages`. */
const packages = ['web', 'website', 'site', 'www', 'app', 'frontend', 'client', 'ui', 'desktop', 'docs'];
const packagesIn = ['apps', 'packages'];
const mostPackages = 20;
const built = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'coverage']);

const mostBytes = 256 * 1024;
const mostSide = 2048;
/** Of files that look like one and are none. */
const mostTried = 12;

const form = /^(favicon|icon|app[-_]?icon|apple-touch-icon(?:-precomposed)?|logo)(?:[-_]?(\d{1,4})(?:x\d{1,4})?)?(\.(?:svg|png|webp|ico))$/;
/** Null: no name of an icon. Without a size in its name it is taken for large enough. */
function rankOf(file: string): { name: number; size: number } | null {
  const [, kind, size, ending] = form.exec(file.toLowerCase()) ?? [];
  if (!kind) return null;
  const name = names.indexOf(kind.replace(/^app[-_]?icon$/, 'appicon').replace('-precomposed', '') + ending);
  // The smallest that is sharp on a phone, else the largest there is.
  return name < 0 ? null : { name, size: !size || Number(size) >= 64 ? Number(size ?? 64) : 10_000 - Number(size) };
}

/** The icon in a project's own files. Rejects when the folder cannot be read; null: it has none. Nothing is run, and nothing outside is read. */
export async function findIcon(folder: string): Promise<NonNullable<ProjectLine['icon']> | null> {
  const root = await realpath(folder);
  const first = await readdir(root, { withFileTypes: true });
  const found = await iconIn(root, '', first);
  // A home folder with a `web` in it is no repository, and what lies there is another project.
  if (found || !first.some(({ name }) => name === '.git')) return found;
  const inner = await Promise.all(packagesIn.filter((name) => has(first, name)).map(async (name) =>
    foldersIn(await list(path.join(root, name))).filter((one) => !one.startsWith('.') && !built.has(one)).sort().slice(0, mostPackages).map((one) => `${name}/${one}`)));
  for (const at of [...packages.filter((name) => has(first, name)), ...inner.flat()]) {
    const icon = await iconIn(root, at, await list(path.join(root, at)));
    if (icon) return icon;
  }
  return null;
}

async function iconIn(root: string, at: string, entries: Dirent[]): Promise<NonNullable<ProjectLine['icon']> | null> {
  const there = folders.filter((folder) => folder === '' || has(entries, folder.split('/')[0]!));
  const all = await Promise.all(there.map(async (folder, place) =>
    (folder === '' ? entries : await list(path.join(root, at, folder))).flatMap(({ name }) => {
      const rank = rankOf(name);
      return rank ? [{ ...rank, place, path: path.posix.join(at, folder, name) }] : [];
    })));
  const likely = all.flat().sort((a, b) => a.name - b.name || a.place - b.place || a.size - b.size);
  for (const { path: name } of likely.slice(0, mostTried)) {
    const version = await versionOf(root, name).catch(() => null);
    if (version) return { path: name, version };
  }
  return null;
}

/** Null: it leads out of the project, or is no picture for a small place. */
async function versionOf(root: string, name: string): Promise<string | null> {
  const real = await realpath(path.join(root, name));
  if (within(root, real)?.split(path.sep).some(isVersionControl) ?? true) return null;
  // Without waiting, should it be a pipe.
  const handle = await open(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stats = await handle.stat();
    const { size, mtimeMs, ino } = stats;
    if (!stats.isFile() || size === 0 || size > mostBytes) return null;
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    return isPicture(buffer.subarray(0, bytesRead), path.extname(name)) ? [ino, Math.round(mtimeMs), size].map((one) => one.toString(36)).join('-') : null;
  } finally {
    await handle.close();
  }
}

function isPicture(head: Buffer, ending: string): boolean {
  if (ending.toLowerCase() === '.svg') return /<svg[\s>]/i.test(head.toString('latin1'));
  // Many an `.ico` is one too. A few bytes can unfold to more than a phone has room for.
  if (head.subarray(1, 4).toString() === 'PNG') return head.length > 24 && Math.max(head.readUInt32BE(16), head.readUInt32BE(20)) <= mostSide;
  return head.subarray(8, 12).toString() === 'WEBP' || head.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]));
}

const list = (folder: string): Promise<Dirent[]> => readdir(folder, { withFileTypes: true }).catch(() => []);
/** Links are no folders here, so none is followed out of the project. */
const foldersIn = (entries: Dirent[]): string[] => entries.filter((entry) => entry.isDirectory()).map(({ name }) => name);
const has = (entries: Dirent[], folder: string): boolean => entries.some((entry) => entry.name === folder && entry.isDirectory());
