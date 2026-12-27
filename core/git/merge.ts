import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, rmSync, type Stats } from 'node:fs';
import path from 'node:path';
import { changes, commitOf, contains, look, ready, spelling } from './look.ts';
import { git, inTurn, line, list, RunError, type Write } from './run.ts';
import { Stop, type Stuck } from './stuck.ts';
import { worktrees } from './worktree.ts';

// Each says no to a setting that would touch the person's files in another way than told: stash them, write over ignored ones, or leave the merge open.
const careful = ['-q', '--commit', '--no-squash', '--no-autostash', '--no-overwrite-ignore', '--no-stat', '--no-edit'];
const merge = ['-c', 'rerere.enabled=false', '-c', 'submodule.recurse=false', 'merge', ...careful];

/**
 * Merges `tip` into `branch`, which is checked out in `folder`; with a conflict nothing is touched. `touch` is awaited right before the first
 * file changes; `begun` says that this was so before and nobody knows how far it came.
 */
export function mergeIn(folder: string, branch: string, tip: string, name: string, touch: () => Promise<void>, begun: boolean): Promise<void> {
  return inTurn(folder, async (write) => {
    if (begun && (await commitOf(folder, 'MERGE_HEAD')) === tip && !(await changes(folder)).some((change) => change.open)) await write(folder, ['merge', '--abort']);
    const { head } = await ready(folder, branch);
    if (!head) throw new Stop({ kind: 'gone', what: 'commit', name: folder });
    if (await contains(folder, head, tip)) return;

    const [tree, ...conflicts] = list(await git(folder, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', head, tip], { ok: [0, 1] })).filter(Boolean);
    if (conflicts.length) throw new Stop({ kind: 'conflict', files: [...new Set(conflicts)], with: name });
    if (begun) await takeBack(write, folder, tree!);
    const open = (await changes(folder)).filter((change) => change.kind !== 'untracked').map((change) => change.path);
    if (open.length) throw new Stop({ kind: 'dirty', why: 'open', files: open, folder });
    const { untracked } = await inTheWay(folder, tree!);
    if (untracked.length) throw new Stop({ kind: 'dirty', why: 'untracked', files: untracked, folder });
    await tryFilters(folder, tree!);

    await touch();
    try {
      await write(folder, [...merge, '--ff', '-m', `Merge branch '${name}' into ${branch}`, tip]);
    } catch (error) {
      if (!(error instanceof RunError)) throw error;
      if (await contains(folder, 'HEAD', tip)) return;
      if (await commitOf(folder, 'MERGE_HEAD')) {
        const files = (await changes(folder)).filter((change) => change.kind === 'conflict').map((change) => change.path);
        await write(folder, ['merge', '--abort']);
        if (files.length) throw new Stop({ kind: 'conflict', files, with: name });
        if (error.code === 1) throw new Stop({ kind: 'hook', hook: 'merge', said: error.said });
      } else {
        await takeBack(write, folder, tree!);
      }
      throw error;
    }
  });
}

/** Whether the branch `into` would be another one with `branch` merged into it: neither merged nor put there in some other way. */
export async function lacks(folder: string, into: string, branch: string): Promise<boolean> {
  const [there, its] = [await commitOf(folder, `refs/heads/${into}`), await commitOf(folder, `refs/heads/${branch}`)];
  if (!there || !its) return false;
  const [tree] = list(await git(folder, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', there, its], { ok: [0, 1] }));
  return tree !== line(await git(folder, ['rev-parse', `${there}^{tree}`]));
}

export type Here =
  /** The branch is there. `folder` is where it is checked out, null when nowhere. */
  | { state: 'up'; folder: string | null }
  /**
   * The branch and its folder were left alone. `open`, `untracked`: these files of the person are in the way. `busy`: a merge or the like is
   * going on. `moved`: it has commits the goal does not have. `half`: Git broke off, and these files are neither the old nor the new ones.
   */
  | { state: 'left'; folder: string | null; why: 'open' | 'untracked' | 'busy' | 'moved' | 'gone' | 'half' | 'git'; files: string[]; said: string }
  /** There is no such branch on this machine. */
  | { state: 'none' };

/** Why it was left alone, for a person. */
export function stuckHere(here: Here & { state: 'left' }, into: string): Stuck {
  const { why, files, said } = here;
  const folder = here.folder ?? into;
  if (why === 'open' || why === 'untracked' || why === 'busy') return { kind: 'dirty', why, files, folder };
  if (why === 'gone') return { kind: 'gone', what: 'folder', name: folder };
  if (why === 'moved') return { kind: 'refused', said };
  return { kind: 'git', said, files };
}

/** Moves a branch forward to `to`, with the folder it is checked out in, unless a file of the person is in the way. */
export function bringUp(repository: string, branch: string, to: string, touch: () => Promise<void>, begun: boolean): Promise<Here> {
  return inTurn(repository, async (write) => {
    const at = await commitOf(repository, `refs/heads/${branch}`);
    if (!at) return { state: 'none' };
    const [place, ...more] = (await worktrees(repository)).filter((worktree) => worktree.branch === branch);
    const folder = place?.folder ?? null;
    const left = (why: (Here & { state: 'left' })['why'], files: string[] = [], said = ''): Here => ({ state: 'left', folder, why, files, said });
    if (await contains(repository, at, to)) return { state: 'up', folder };
    if (!(await contains(repository, to, at))) return left('moved');
    if (!folder) {
      // Git itself refuses here when the branch is in a rebase somewhere, or not simply behind.
      const moved = await write(repository, ['-c', 'protocol.version=2', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', '.', `${to}:refs/heads/${branch}`], { ok: [0, 1, 128] });
      return moved.code === 0 ? { state: 'up', folder } : left('busy', [], moved.said);
    }
    const now = await look(folder);
    if (!now) return left('gone');
    if (now.busy || more.length) return left('busy', now.busy ? [now.busy] : []);
    if (begun) await takeBack(write, folder, to);
    const { open, untracked } = await inTheWay(folder, to);
    if (open.length) return left('open', open);
    if (untracked.length) return left('untracked', untracked);
    try {
      await tryFilters(folder, to);
      await touch();
      await write(folder, [...merge, '--ff-only', to]);
      return { state: 'up', folder };
    } catch (error) {
      if (!(error instanceof RunError)) throw error;
      if ((await commitOf(folder, 'HEAD')) === to) return { state: 'up', folder };
      const files = await takeBack(write, folder, to);
      return left(files.length ? 'half' : 'git', files, error.said || error.message);
    }
  });
}

type Planned = { path: string; how: string; mode: string; id: string };

/** The files that going from the last commit to `to` writes or removes. */
async function planned(folder: string, to: string): Promise<Planned[]> {
  const words = list(await git(folder, ['diff-tree', '-r', '-z', '--raw', '--no-renames', 'HEAD', to]));
  return words.flatMap((record, at) => {
    if (at % 2) return [];
    const [, mode = '', , id = '', how = ''] = record.split(' ');
    return [{ path: words[at + 1]!, how, mode, id }];
  });
}

/** Files of the person that going to `to` would write over, also ignored ones. */
export async function inTheWay(folder: string, to: string): Promise<{ open: string[]; untracked: string[] }> {
  const plan = await planned(folder, to);
  const paths = new Set(plan.map((file) => file.path));
  const open = (await changes(folder)).filter((change) => change.kind !== 'untracked' && paths.has(change.path)).map((change) => change.path);
  const spell = await spelling(folder);
  const there = new Set(plan.filter((file) => file.how === 'A').flatMap((file) => firstObstacle(folder, file.path)).map(spell));
  if (there.size === 0) return { open, untracked: [] };
  // All that Git does not have, ignored files too. Asked for by name it would miss one that is spelled in another way.
  const unknown = list(await git(folder, ['ls-files', '-z', '--others'], { size: 512 * 1024 * 1024 }));
  const isThere = (file: string) => file.split('/').some((_, at, parts) => there.has(parts.slice(0, at + 1).join('/')));
  return { open, untracked: unknown.filter((file) => isThere(spell(file).replace(/\/$/, ''))) };
}

/** What stands on disk where `file` is to go: itself, or something that is no folder on the way to it. */
export function firstObstacle(folder: string, file: string): string[] {
  const parts = file.split('/');
  for (let length = 1; length <= parts.length; length++) {
    const part = parts.slice(0, length).join('/');
    const found = onDisk(folder, part);
    if (!found) return [];
    if (length === parts.length || !found.isDirectory()) return [part];
  }
  return [];
}

const onDisk = (folder: string, file: string): Stats | undefined => {
  try {
    return lstatSync(path.join(folder, file));
  } catch {
    return undefined;
  }
};

/**
 * Git removes a file before its filter (such as git-lfs) writes the new one, so a filter that fails has to be found before that.
 * One that only comes with `to` is not seen here; then `takeBack` has to mend it.
 */
export async function tryFilters(folder: string, to: string): Promise<void> {
  const files = (await planned(folder, to)).filter((file) => file.how !== 'D' && file.mode.startsWith('100'));
  if (files.length === 0) return;
  const words = list(await git(folder, ['check-attr', '-z', '--stdin', 'filter'], { input: files.map((file) => `${file.path}\0`).join('') }));
  for (let at = 0; at < words.length; at += 3) {
    if (['unspecified', 'unset', 'set'].includes(words[at + 2]!)) continue;
    const file = files.find((one) => one.path === words[at])!;
    await git(folder, ['cat-file', '--filters', `--path=${file.path}`, file.id], { silent: true, time: 10 * 60_000 });
  }
}

/**
 * Git writes files one by one. When it dies in between, the branch is where it was and the folder holds a part of `to`. Takes back what is
 * exactly Git's and returns the files that are still neither. Only for a folder in which nothing was in the way before.
 */
async function takeBack(write: Write, folder: string, to: string): Promise<string[]> {
  const plan = new Map((await planned(folder, to)).filter((file) => file.mode !== '160000').map((file) => [file.path, file]));
  const differs = async () => (await changes(folder)).filter((change) => plan.has(change.path));
  const back: string[] = [];
  for (const file of plan.values()) {
    if (file.how === 'A' && onDisk(folder, file.path) && (await isWritten(folder, file))) rmSync(path.join(folder, file.path));
  }
  for (const change of await differs()) {
    const file = plan.get(change.path)!;
    if (file.how !== 'A' && !change.staged && (!onDisk(folder, file.path) || (await isWritten(folder, file)))) back.push(file.path);
  }
  if (back.length) await write(folder, ['checkout-index', '-q', '-f', '-z', '--stdin'], { input: back.map((file) => `${file}\0`).join(''), ok: [0, 1, 128] });
  return (await differs()).map((change) => change.path);
}

/** Whether a file on disk is what `to` holds. */
async function isWritten(folder: string, file: Planned): Promise<boolean> {
  const full = path.join(folder, file.path);
  const found = onDisk(folder, file.path)!;
  if (found.isSymbolicLink() !== (file.mode === '120000') || found.isDirectory()) return false;
  const bytes = found.isSymbolicLink() ? readlinkSync(full, 'buffer') : readFileSync(full);
  const id = createHash(file.id.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  if (id === file.id || found.isSymbolicLink()) return id === file.id;
  try {
    return line(await git(folder, ['hash-object', '--stdin', `--path=${file.path}`], { input: bytes })) === file.id;
  } catch {
    return false;
  }
}
