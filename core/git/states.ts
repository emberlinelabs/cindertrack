import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { changes, commitOf, type Spot } from './look.ts';
import { type Entry, nul, quiet, withOwnIndex } from './own-index.ts';
import { git, line, list, minute } from './run.ts';

/** A file that is not in a state: over 20 MB, or a repository of its own. */
export type Left = { path: string; why: 'large' | 'repository'; size: number };
export type State = { tree: string; head: string | null; left: Left[] };

const largest = 20 * 1024 * 1024;

/**
 * The folder as it is now, as a tree of Git: new files too, ignored ones not, and those that Git was told not to look at. The person's index is
 * not touched and no hook runs. It waits for nobody: only new objects are written, and those are in nobody's way.
 */
export async function stateOf({ top, within }: Spot, options: { want?: (file: string) => boolean; most?: number; time?: () => number } = {}): Promise<State> {
  const { want = () => true, most = largest, time = () => minute } = options;
  return withOwnIndex(top, async (own) => {
    const ask = (args: string[], input?: string) => git(top, args, { env: own, input, time: time(), size: 512 * 1024 * 1024 });
    await showHidden(top, own, time());

    const left: Left[] = [];
    const files = new Set<string>();
    for (const { path: file } of await changes(top, { within, env: own, time: time(), size: 512 * 1024 * 1024 })) {
      if (!want(file)) continue;
      const there = found(top, file);
      if (file.endsWith('/')) left.push({ path: file, why: 'repository', size: 0 });
      else if (there?.isFile() && there.size > most) left.push({ path: file, why: 'large', size: there.size });
      else files.add(file);
    }
    if (files.size) await ask(['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], nul([...files]));
    const [tree, head] = await Promise.all([ask(['write-tree']), commitOf(top, 'HEAD')]);
    return { tree: line(tree), head, left };
  });
}

/** Makes an index of our own look at files that Git was told to take as unchanged. False: there are none. */
async function showHidden(top: string, own: Record<string, string>, time: number): Promise<boolean> {
  const ask = (args: string[], input?: string) => git(top, args, { env: own, input, time, size: 512 * 1024 * 1024 });
  const hidden = list(await ask(['ls-files', '-v', '-z'])).filter((record) => /^[a-zS] /.test(record));
  const unchanged = hidden.filter((record) => /^[a-z]/.test(record)).map((record) => record.slice(2));
  if (unchanged.length) await ask(['update-index', '--no-assume-unchanged', '-z', '--stdin'], nul(unchanged));
  // Of a sparse checkout most files are not there on purpose, which is no deletion.
  const sparse = hidden.filter((record) => /^s/i.test(record)).map((record) => record.slice(2)).filter((file) => found(top, file));
  if (sparse.length) await ask(['update-index', '--no-skip-worktree', '-z', '--stdin'], nul(sparse));
  return unchanged.length + sparse.length > 0;
}

/** Changed files that Git does not speak of, because it was told not to look at them. */
export async function unseen(top: string): Promise<string[]> {
  return withOwnIndex(top, async (own) => {
    if (!(await showHidden(top, own, minute))) return [];
    const seen = new Set((await changes(top)).map((change) => change.path));
    return (await changes(top, { env: own })).map((change) => change.path).filter((file) => !seen.has(file));
  });
}

const found = (top: string, file: string) => {
  try {
    return lstatSync(path.join(top, file));
  } catch {
    return null;
  }
};

/** The tree with these files as given; null takes one out. */
export async function treeWith(top: string, tree: string, files: Map<string, Entry | null>): Promise<string> {
  return withOwnIndex(top, async (own) => {
    await git(top, ['read-tree', tree], { env: own });
    await git(top, ['update-index', '-z', '--index-info'], { env: own, input: indexInfo(files, tree.length) });
    return line(await git(top, ['write-tree'], { env: own }));
  });
}

export const indexInfo = (files: Map<string, Entry | null>, length: number): string =>
  // First what goes: a folder may come in the place of a file.
  [...files].sort(([, a], [, b]) => Number(a !== null) - Number(b !== null)).map(([file, entry]) => `${entry?.mode ?? '0'} ${entry?.id ?? '0'.repeat(length)}\t${file}\0`).join('');

/** Files that are different in two trees or commits, as they are in each. */
export async function between(top: string, one: string, other: string, within = ''): Promise<Map<string, [Entry | null, Entry | null]>> {
  const words = list(await git(top, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', '--end-of-options', one, other], { size: 512 * 1024 * 1024 }));
  const all = new Map<string, [Entry | null, Entry | null]>();
  for (let at = 0; at < words.length; at += 2) {
    const [was = '', is = '', old = '', now = ''] = words[at]!.slice(1).split(' ');
    const entry = (mode: string, id: string) => (mode === '000000' ? null : { mode, id });
    if (words[at + 1]!.startsWith(within)) all.set(words[at + 1]!, [entry(was, old), entry(is, now)]);
  }
  return all;
}

export const isSame = (one: Entry | null | undefined, other: Entry | null | undefined): boolean => (one?.id ?? null) === (other?.id ?? null) && (one?.mode ?? null) === (other?.mode ?? null);

const who = { GIT_AUTHOR_NAME: 'CinderTrack', GIT_AUTHOR_EMAIL: 'cindertrack@localhost', GIT_COMMITTER_NAME: 'CinderTrack', GIT_COMMITTER_EMAIL: 'cindertrack@localhost' };

/** Keeps a tree as a commit that nobody sees, with what is to be known about it. */
export async function commitTree<Note extends { at: number }>(top: string, tree: string, parents: string[], note: Note): Promise<string> {
  const date = `@${Math.floor(note.at / 1000)} +0000`;
  const args = ['-c', 'i18n.commitEncoding=UTF-8', 'commit-tree', ...parents.flatMap((parent) => ['-p', parent]), '-F', '-', tree];
  return line(await git(top, args, { env: { ...who, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, input: JSON.stringify(note) }));
}

/** Everything of ours in a repository is below this: no branch, no tag, and `git push` does not send it. */
export const ours = 'refs/cindertrack';

/** An id as a part of a ref's name. One disk in two takes `a` and `A` for the same. */
export const refPart = (id: string): string => (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : `x${createHash('sha256').update(id).digest('hex').slice(0, 40)}`);

export type KeptRef<Note> = { ref: string; commit: string; parents: string[]; note: Note };

export async function keptBelow<Note extends { at: number }>(top: string, below: string): Promise<KeptRef<Note>[]> {
  const { out } = await git(top, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(parent)%00%(contents:subject)', below]);
  const all = String(out).split('\n').filter(Boolean).flatMap((record) => {
    const [ref = '', commit = '', parents = '', text = ''] = record.split('\0');
    try {
      return [{ ref, commit, parents: parents.split(' ').filter(Boolean), note: JSON.parse(text) as Note }];
    } catch {
      // Not one of ours.
      return [];
    }
  });
  return all.sort((a, b) => a.note.at - b.note.at);
}

export async function setRef(top: string, ref: string, commit: string): Promise<void> {
  await git(top, ['update-ref', '--no-deref', ref, commit], { env: quiet });
}

export async function dropRefs(top: string, refs: string[]): Promise<void> {
  if (refs.length) await git(top, ['update-ref', '--stdin'], { env: quiet, input: refs.map((ref) => `delete ${ref}\n`).join('') });
}
