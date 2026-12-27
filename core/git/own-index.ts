import { constants, copyFileSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { git, line, list } from './run.ts';

type Env = Record<string, string>;

/** No hook and no helper process of the person runs for what only looks. */
const settings = { 'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false', 'core.splitIndex': 'false' };
export const quiet: Env = asEnv(settings);

function asEnv(all: Record<string, string>): Env {
  const pairs = Object.entries(all).flatMap(([name, value], at) => [[`GIT_CONFIG_KEY_${at}`, name], [`GIT_CONFIG_VALUE_${at}`, value]]);
  return { GIT_CONFIG_COUNT: String(pairs.length / 2), ...Object.fromEntries(pairs) };
}

/** On a Mac Git composes the accents of its arguments, and then does not find a name that is stored in the other form. */
export const exactNames: Env = asEnv({ ...settings, 'core.precomposeUnicode': 'false' });

/** Lends `work` an index beside the person's that begins as a copy of it: Git then reads only changed files, and theirs stays as it is. */
export async function withOwnIndex<T>(folder: string, work: (env: Env) => Promise<T>): Promise<T> {
  const theirs = line(await git(folder, ['rev-parse', '--path-format=absolute', '--git-path', 'index']));
  const place = mkdtempSync(path.join(tmpdir(), 'cindertrack-index-'));
  const own = path.join(place, 'index');
  try {
    const found = statSync(theirs, { throwIfNoEntry: false });
    if (found) {
      copyFileSync(theirs, own, constants.COPYFILE_FICLONE);
      // By the time of its index Git knows which files may have changed in the same moment. Too early only makes it look twice.
      const time = (Math.floor(found.mtimeMs) - 1) / 1000;
      utimesSync(own, time, time);
    }
    return await work({ ...quiet, GIT_INDEX_FILE: own });
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}

/** Tells an index of our own of new files without reading them, so that a comparison shows them, also as the new name of an old file. */
export async function nameNew(folder: string, env: Env, files: string[]): Promise<void> {
  if (files.length) await git(folder, ['add', '--intent-to-add', '--force', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: pathspecs(files) });
}

export const pathspec = (file: string): string => `:(top,literal)${file}`;
export const pathspecs = (files: string[]): string => files.map((file) => `${pathspec(file)}\0`).join('');
export const nul = (files: string[]): string => files.map((file) => `${file}\0`).join('');

export type Entry = { mode: string; id: string };

/** These files as a tree or commit holds them; one that is not there is left out. */
export async function entriesOf(folder: string, tree: string, files?: string[]): Promise<Map<string, Entry>> {
  const wanted = files && new Set(files);
  const found = new Map<string, Entry>();
  if (wanted?.size === 0) return found;
  for (const record of list(await git(folder, ['ls-tree', '-r', '-z', '--full-tree', tree], { size: 512 * 1024 * 1024 }))) {
    const at = record.indexOf('\t');
    const file = record.slice(at + 1);
    if (wanted && !wanted.has(file)) continue;
    const [mode = '', , id = ''] = record.slice(0, at).split(' ');
    found.set(file, { mode, id });
  }
  return found;
}
