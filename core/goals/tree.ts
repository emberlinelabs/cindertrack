import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { guardOf } from '../git/programs.ts';
import { trueGit } from '../git/true-git.ts';

export interface Look {
  /** Stands for the content of all files: the same files, the same text. */
  tree: string;
  /** What is different from the base, `id` stands for what it is now; null: nobody can tell. */
  files: { path: string; added: number; removed: number; id: string }[] | null;
}

const run = promisify(execFile);

/** Names of files are bytes. As `latin1` none is lost that is no UTF-8, and Git finds it again; `textOf` is what a person reads. */
type Letters = 'utf8' | 'latin1';
const textOf = (name: string): string => Buffer.from(name, 'latin1').toString();

async function git(folder: string, words: string[], extra: NodeJS.ProcessEnv = {}, input = '', letters: Letters = 'utf8'): Promise<string> {
  // Git's own variables would lead to another repository when the core was started from a hook.
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const guard = await guardOf(folder, 'look', extra);
  const running = run(trueGit(), ['-C', folder, ...words], {
    env: { ...environment, ...extra, ...guard },
    maxBuffer: 64 * 1024 * 1024,
    encoding: letters,
  });
  // One that ends before it has read all of it says why with its end.
  running.child.stdin!.on('error', () => {}).end(input, letters);
  return (await running).stdout;
}

/** The commit a folder stands on, null where there is none. */
export async function headOf(folder: string): Promise<string | null> {
  return git(folder, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']).then((text) => text.trim(), () => null);
}

/** The branch that is checked out in a folder, null where there is none. */
export async function branchOf(folder: string): Promise<string | null> {
  return git(folder, ['symbolic-ref', '-q', '--short', 'HEAD']).then((text) => text.trim(), () => null);
}

/** The top of the checkout a folder is in, null without Git. */
export async function topOf(folder: string): Promise<string | null> {
  return git(folder, ['rev-parse', '--show-toplevel']).then((text) => text.trimEnd(), () => null);
}

/** What tells whether a file was written since: its size and time. The names are from the top of the checkout. */
export async function marksOf(folder: string, names: string[]): Promise<Record<string, string>> {
  const top = await topOf(folder);
  if (top === null) return {};
  const mark = (name: string) => lstat(path.join(top, name)).then(({ size, mtimeMs }) => `${size} ${mtimeMs}`, () => 'gone');
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await mark(name)])));
}

/** The files of a folder as they are now, uncommitted ones too, without what Git ignores. */
export async function look(folder: string, base: string | null): Promise<Look> {
  const place = await mkdtemp(path.join(tmpdir(), 'cindertrack-look-'));
  try {
    return await lookWithGit(folder, base, place);
  } catch {
    return { tree: await scan(folder), files: null };
  } finally {
    await rm(place, { recursive: true, force: true });
  }
}

/** Larger ones are only read, never copied, and nobody counts their lines. */
const largest = 20 * 1024 * 1024;

/** What earlier looks at a checkout have read of files that are not committed, by name, and the lines that differ between two entries. */
interface Known {
  files: Map<string, { mark: string; entry: string; isLarge: boolean }>;
  lines: Map<string, { added: number; removed: number }>;
}
/**
 * An open goal is looked at again and again: what has not been written since is not read again.
 * shortcut: a file is not read again when only the rules change by which Git reads it (`.gitattributes`); it is once it is written, or the core begins anew.
 */
const known = new Map<string, Known>();
const mostKnown = 50;

/** With an index and a store of objects of its own, so that the person's stay as they are. */
async function lookWithGit(folder: string, base: string | null, place: string): Promise<Look> {
  // The top comes last: its name may itself hold line ends.
  const [index, objects, ...rest] = (await git(folder, ['rev-parse', '--git-path', 'index', '--git-path', 'objects', '--show-toplevel'])).trimEnd().split('\n');
  const top = rest.join('\n');
  const own = {
    GIT_INDEX_FILE: path.join(place, 'index'),
    GIT_OBJECT_DIRECTORY: path.join(place, 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: path.resolve(folder, objects!),
  };
  await mkdir(own.GIT_OBJECT_DIRECTORY);
  // Begun from the person's index, only changed files are read. Its time is what Git finds changes of the same second by.
  await cp(path.resolve(folder, index!), own.GIT_INDEX_FILE, { preserveTimestamps: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const from = base ?? (await git(top, ['hash-object', '-t', 'tree', '/dev/null'])).trim();

  const before = known.get(top);
  const files = await readInto(top, own, before?.files ?? new Map());
  // Of files that were read by an earlier look only the name of the content is here.
  const tree = (await git(top, ['write-tree', '--missing-ok'], own)).trim();
  const differs = await rawBetween(top, from, tree, own);
  const lines = new Map(differs.flatMap(({ key }) => (before?.lines.has(key) ? [[key, before.lines.get(key)!] as const] : [])));
  const uncounted = differs.filter(({ key, path }) => !lines.has(key) && !files.get(path)?.isLarge);
  if (uncounted.some(({ path, now }) => before?.files.get(path) === files.get(path) && files.get(path)?.entry === now)) {
    // Against another commit than before, their text is needed once more.
    known.delete(top);
    await rm(place, { recursive: true, force: true });
    await mkdir(place);
    return lookWithGit(folder, base, place);
  }
  for (const [key, count] of await countLines(top, uncounted, own)) lines.set(key, count);

  known.delete(top);
  known.set(top, { files, lines });
  if (known.size > mostKnown) known.delete(known.keys().next().value!);
  return { tree, files: differs.map(({ path, now, key }) => ({ path: textOf(path), ...(lines.get(key) ?? { added: 0, removed: 0 }), id: now })) };
}

/** Brings the index to what stands in the folder, as `git add -A` does, but without reading what is known, and without a copy of what is large. */
async function readInto(top: string, own: NodeJS.ProcessEnv, before: Known['files']): Promise<Known['files']> {
  const names = [...new Set((await git(top, ['ls-files', '-z', '--modified', '--others', '--exclude-standard'], own, '', 'latin1')).split('\0').filter(Boolean))];
  const files: Known['files'] = new Map();
  const [gone, small, large, folders]: string[][] = [[], [], [], []];
  const marks = new Map<string, string>();
  for (const name of names) {
    const its = await lstat(Buffer.concat([Buffer.from(`${top}/`), Buffer.from(name, 'latin1')]), { bigint: true }).catch((error: NodeJS.ErrnoException) => error);
    if (its instanceof Error) {
      // One in a folder that is closed to us is there: it counts as the index has it.
      if (['ENOENT', 'ENOTDIR'].includes(its.code!)) gone!.push(name);
      continue;
    }
    if (its.isDirectory()) {
      folders!.push(name.replace(/\/$/, ''));
      continue;
    }
    const mark = [its.mode, its.size, its.mtimeNs, its.ctimeNs, its.ino].join(' ');
    const one = before.get(name);
    if (one?.mark === mark) files.set(name, one);
    else (its.size > largest ? large! : small!).push(name);
    marks.set(name, mark);
  }
  const update = (words: string[], list: string[]) => (list.length === 0 ? '' : git(top, ['update-index', '--add', '--remove', '--replace', ...words, '-z', '--stdin'], own, list.map((name) => `${name}\0`).join(''), 'latin1'));
  await update([], gone!);
  // A repository in the folder, or a folder in the place of a file. One without a commit is nothing Git could name.
  for (const name of folders!) await Promise.resolve(update([], [name])).catch(() => {});
  if (files.size > 0) {
    // Those of a conflict stand there three times.
    const lines = [...files].flatMap(([name, { entry }]) => [`0 ${'0'.repeat(entry.length - 7)}\t${name}\0`, `${entry}\t${name}\0`]);
    await git(top, ['update-index', '--replace', '-z', '--index-info'], own, lines.join(''), 'latin1');
  }
  await update([], small!);
  await update(['--info-only'], large!);
  if (small!.length + large!.length === 0) return files;
  const [read, isLarge] = [new Set([...small!, ...large!]), new Set(large)];
  for (const record of (await git(top, ['ls-files', '-s', '-z'], own, '', 'latin1')).split('\0')) {
    const at = record.indexOf('\t');
    const name = record.slice(at + 1);
    if (read.has(name)) files.set(name, { mark: marks.get(name)!, entry: record.slice(0, at - 2), isLarge: isLarge.has(name) });
  }
  return files;
}

const none = /^0+$/;
/** The files that are not the same in both, `was` and `now` as "mode id"; `key` stands for both. No file is read. */
async function rawBetween(top: string, from: string, tree: string, env: NodeJS.ProcessEnv): Promise<{ path: string; was: string; now: string; key: string }[]> {
  const all = (await git(top, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', from, tree], env, '', 'latin1')).split('\0').filter(Boolean);
  return Array.from({ length: all.length / 2 }, (_, at) => {
    const [oldMode, newMode, oldId, newId] = all[2 * at]!.slice(1).split(' ');
    const [was, now] = [`${oldMode} ${oldId}`, `${newMode} ${newId}`];
    return { path: all[2 * at + 1]!, was, now, key: `${was} ${now}` };
  });
}

/** By key. The two trees that are compared hold nothing but these files, because the text of others may not be there. */
async function countLines(top: string, files: Awaited<ReturnType<typeof rawBetween>>, env: NodeJS.ProcessEnv): Promise<Map<string, { added: number; removed: number }>> {
  if (files.length === 0) return new Map();
  const treeOf = async (side: 'was' | 'now') => {
    const own = { ...env, GIT_INDEX_FILE: `${env.GIT_INDEX_FILE}-${side}` };
    const lines = files.filter((file) => !none.test(file[side].split(' ')[1]!)).map((file) => `${file[side]}\t${file.path}\0`);
    await git(top, ['update-index', '-z', '--index-info'], own, lines.join(''), 'latin1');
    return (await git(top, ['write-tree', '--missing-ok'], own)).trim();
  };
  const [was, now] = [await treeOf('was'), await treeOf('now')];
  const counts = new Map((await filesIn(top, was, now, env)).map(({ path, added, removed }) => [path, { added, removed }]));
  return new Map(files.flatMap(({ path, key }) => (counts.has(textOf(path)) ? [[key, counts.get(textOf(path))!] as const] : [])));
}

/** What is different between two trees, or commits. */
export async function filesIn(top: string, base: string | null, tree: string, env: NodeJS.ProcessEnv = {}): Promise<NonNullable<Look['files']>> {
  const from = base ?? (await git(top, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
  const lines = await git(top, ['-c', `core.bigFileThreshold=${largest}`, 'diff-tree', '-r', '-z', '--raw', '--numstat', '--no-renames', from, tree], env);
  // First ":mode mode id id how" and its name for each file, then its lines and its name in one.
  const all = lines.split('\0').filter(Boolean);
  const count = all.length / 3;
  return all.slice(2 * count).map((line, at) => {
    const [added, removed, ...name] = line.split('\t');
    const [, mode, , id] = all[2 * at]!.split(' ');
    // Git writes "-" for what is no text.
    return { path: name.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, id: `${mode} ${id}` };
  });
}

/**
 * Without Git: the newest change and the number of files. Good enough: only a change that keeps both, such as one file put in the place of
 * another with an older date, goes unseen.
 */
async function scan(folder: string): Promise<string> {
  let newest = 0;
  let count = 0;
  const folders = [folder];
  for (const one of folders) {
    // A folder that is gone or closed to us has no files.
    for (const entry of await readdir(one, { withFileTypes: true }).catch(() => [])) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const name = path.join(one, entry.name);
      if (entry.isDirectory()) {
        folders.push(name);
        continue;
      }
      const file = await lstat(name).catch(() => null);
      if (!file) continue;
      newest = Math.max(newest, file.mtimeMs);
      count++;
    }
  }
  return `${count} files, newest ${newest}`;
}
