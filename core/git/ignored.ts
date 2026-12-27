import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathspec } from './own-index.ts';
import { git, list, run } from './run.ts';

/** What tools make again from what is committed, by the name of a folder or file. `out` and `bin` are not here: people keep results there. */
const madeAgain = new Set([
  'node_modules', 'dist', 'build', 'target', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache', '.vite', '.venv', 'venv', '__pycache__',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.gradle', '.dart_tool', 'DerivedData', 'Pods', '.eslintcache', '.DS_Store', 'Thumbs.db',
]);
const isMadeAgain = (name: string) => madeAgain.has(name) || /\.(pyc|tsbuildinfo)$/.test(name);
const largestCompared = 1024 * 1024 * 1024;
const size = 512 * 1024 * 1024;

/** Ignored files of a worktree that go with it: each by its name, and in one line what can be made again. */
export interface Ignored {
  files: string[];
  again: string[];
}

/** Those that the main checkout has just the same are not named: nothing is lost with them. */
export async function ignoredIn(folder: string, main: string): Promise<Ignored> {
  const ask = async (...more: string[]) => list(await git(folder, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', ...more], { size }));
  // Git names some twice: by their folder and by themselves.
  const files = new Set<string>();
  const again = new Set<string>();
  const sort = (found: string[]) => found.filter((file) => {
    const parts = file.split('/');
    const at = parts.findIndex(isMadeAgain);
    if (at >= 0) again.add(parts.slice(0, at + 1).join('/'));
    return at < 0;
  });
  // A folder that is ignored as a whole comes as one name: only what may matter is walked through.
  for (const name of sort(await ask('--directory'))) for (const file of name.endsWith('/') ? sort(await ask('--', pathspec(name))) : [name]) files.add(file);
  return { files: [...files].filter((file) => !isSame(path.join(main, file), path.join(folder, file))), again: [...again].sort() };
}

function isSame(one: string, other: string): boolean {
  const [first, second] = [one, other].map((file) => {
    const found = lstatSync(file, { throwIfNoEntry: false });
    const at = found?.isSymbolicLink() && existsSync(file) ? realpathSync(file) : file;
    const its = found && lstatSync(at, { throwIfNoEntry: false });
    return its?.isFile() && its.size <= largestCompared ? { at, size: its.size } : null;
  });
  return Boolean(first && second && first.size === second.size && readFileSync(first.at).equals(readFileSync(second.at)));
}

/** Files that no link leads out of either folder when they are copied from one to the other. */
export function safeToCopy(from: string, to: string, files: string[]): string[] {
  return files.filter((file) => {
    const source = path.join(from, file);
    return existsSync(source) && isWithin(from, realpathSync(source)) && lstatSync(realpathSync(source)).isFile() && isWithin(to, realpathSync(nearest(path.dirname(path.join(to, file)))));
  });
}

/** Copies files to the same place in another checkout, and never over one that is there. Returns those that have it now. */
export function copyAcross(from: string, to: string, files: string[]): string[] {
  return safeToCopy(from, to, files).filter((file) => {
    const [source, target] = [path.join(from, file), path.join(to, file)];
    if (lstatSync(target, { throwIfNoEntry: false })) return isSame(source, target);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(realpathSync(source), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    return true;
  });
}

const nearest = (folder: string): string => (lstatSync(folder, { throwIfNoEntry: false }) ? folder : nearest(path.dirname(folder)));
export const isWithin = (folder: string, file: string): boolean => file === folder || file.startsWith(folder + path.sep);

/** What it takes on disk; null: that could not be measured. */
export type Weighed = { path: string; bytes: number | null };

export async function weigh(folder: string, names: string[]): Promise<Weighed[]> {
  return Promise.all(names.map(async (name) => {
    const said = await run('du', ['-sk', path.join(folder, name)], '/', { time: 60_000 }).then(({ out }) => String(out), () => '');
    return { path: name, bytes: said ? Number.parseInt(said, 10) * 1024 : null };
  }));
}
