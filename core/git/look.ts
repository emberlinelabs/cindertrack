import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { git, line, list, repositoryOf, RunError, type RunOptions } from './run.ts';
import { Stop } from './stuck.ts';

export type Place = {
  /** Shared by all worktrees of the repository. */
  repository: string;
  /** This checkout's own part of it; the same folder in the main checkout. */
  gitFolder: string;
  /** Null before the first commit. */
  head: string | null;
  /** Null when no branch is checked out. */
  branch: string | null;
  busy: string | null;
};

const marks: [string, string][] = [
  ['MERGE_HEAD', 'merge'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
];

/** What `folder` is, or null when it is not the top of a checkout: Git by itself would look further up and take a repository around it. */
export async function look(folder: string): Promise<Place | null> {
  if (!existsSync(path.join(folder, '.git'))) return null;
  const [shared, own, commit, name] = (await linesOf(folder, 4, ['--path-format=absolute', '--git-common-dir', '--git-dir', 'HEAD^{commit}', '--symbolic-full-name', 'HEAD']).catch(() => null)) ?? [];
  if (name) return placeOf(realpathSync(shared!), realpathSync(own!), commit!, name === 'HEAD' ? '' : name);
  // One without a commit, or that is not whole. First and alone: it knows a checkout whose repository was moved away, on which every Git fails with words
  // of its own.
  const repository = await repositoryOf(folder);
  const [gitFolder, head, branch] = await Promise.all([
    git(folder, ['rev-parse', '--absolute-git-dir']).then((answer) => realpathSync(line(answer))),
    commitOf(folder, 'HEAD'),
    git(folder, ['symbolic-ref', '-q', 'HEAD'], { ok: [0, 1] }),
  ]);
  return placeOf(repository, gitFolder, head, line(branch));
}

const placeOf = (repository: string, gitFolder: string, head: string | null, branch: string): Place => ({
  repository,
  gitFolder,
  head,
  branch: branch.replace(/^refs\/heads\//, '') || null,
  busy: marks.find(([file]) => existsSync(path.join(gitFolder, file)))?.[1] ?? null,
});

/** `count` questions with a line each for an answer, in one start of Git. Null: a name among them holds line ends itself, so each has to be asked alone. */
async function linesOf(folder: string, count: number, questions: string[]): Promise<string[] | null> {
  const lines = String((await git(folder, ['rev-parse', ...questions])).out).split('\n').slice(0, -1);
  return lines.length === count ? lines : null;
}

/** The same, for a folder that is about to be changed. `branch`: the one that has to be checked out there. */
export async function ready(folder: string, branch?: string): Promise<Place & { branch: string }> {
  const place = await look(folder);
  if (!place) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
  if (place.busy) {
    const files = (await changes(folder)).filter((change) => change.kind === 'conflict').map((change) => change.path);
    throw new Stop(files.length ? { kind: 'conflict', files } : { kind: 'dirty', why: 'busy', files: [place.busy], folder });
  }
  // A commit on no branch is lost with the next checkout.
  if (!place.branch) throw new Stop({ kind: 'gone', what: 'branch', name: folder });
  if (branch && branch !== place.branch) throw new Stop({ kind: 'gone', what: 'branch', name: branch });
  return { ...place, branch: place.branch };
}

export type Change = {
  path: string;
  /** The same, one letter for each byte: a name need not be UTF-8, and Git finds it only by its bytes. */
  bytes: string;
  kind: 'tracked' | 'untracked' | 'conflict';
  /** Differs from the last commit in the index; on disk from the index. */
  staged: boolean;
  open: boolean;
  /** In the index, and not in the last commit. */
  added: boolean;
  /** A submodule with changes or new files of its own, which a commit here does not hold. */
  inside: boolean;
};

/**
 * Every file that differs from the last commit and that Git does not ignore. A repository inside this one ends in `/`. `within`: only what is
 * below this folder of the checkout, which ends in `/`.
 */
export async function changes(folder: string, { within = '', ...options }: { within?: string } & Pick<RunOptions, 'env' | 'time' | 'size'> = {}): Promise<Change[]> {
  const only = within ? ['--', `:(top,literal)${within}`] : [];
  const { out } = await git(folder, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none', ...only], options);
  const found = changesIn(out);
  // On a Mac a file that is stored with its accents apart is listed a second time, as a new one with the accents composed.
  if (!found.some((change) => change.kind === 'untracked' && /[^\0-\x7f]/.test(change.path))) return found;
  const apart = new Set(list(await git(folder, ['ls-files', '-z'], options)).filter((file) => file !== file.normalize('NFC')).map((file) => file.normalize('NFC')));
  return found.filter((change) => change.kind !== 'untracked' || !apart.has(change.path));
}

/** What `git status --porcelain=v2 -z` says. */
export const changesIn = (out: Buffer): Change[] =>
  out
    .toString('latin1')
    .split('\0')
    .slice(0, -1)
    .map((record): Change => {
      const kind = record[0] === '1' ? 'tracked' : record[0] === 'u' ? 'conflict' : 'untracked';
      const before = { tracked: 8, conflict: 10, untracked: 1 }[kind];
      const words = record.split(' ');
      const [state = '', submodule = ''] = kind === 'untracked' ? [] : words.slice(1);
      const bytes = words.slice(before).join(' ');
      return {
        path: Buffer.from(bytes, 'latin1').toString(),
        bytes,
        kind,
        staged: kind === 'tracked' && state[0] !== '.',
        open: kind !== 'tracked' || state[1] !== '.',
        added: kind === 'tracked' && state[0] === 'A',
        inside: /^S.*[MU]/.test(submodule),
      };
    });

/** Where a folder lies: the top of its checkout, and the way from there, which is empty or ends in `/`. */
export type Spot = { top: string; within: string };

/** Null: there is no repository. A folder inside one belongs to it. */
export async function spotOf(folder: string): Promise<Spot | null> {
  try {
    const [root, inside] = (await linesOf(folder, 2, ['--show-toplevel', '--show-prefix'])) ?? [];
    if (root !== undefined) return { top: root, within: inside! };
    const [top, within] = await Promise.all([git(folder, ['rev-parse', '--show-toplevel']), git(folder, ['rev-parse', '--show-prefix'])]);
    return { top: line(top), within: line(within) };
  } catch (error) {
    if (error instanceof RunError && /not a git repository|gitfile does not point to|must be run in a work tree/.test(error.said)) return null;
    if (error instanceof RunError && error.why === 'no-folder') throw new Stop({ kind: 'gone', what: 'folder', name: folder });
    throw error;
  }
}

/** The checkout a folder belongs to; a worktree may lie inside of another one. */
export function checkoutOf(folder: string): string | null {
  if (existsSync(path.join(folder, '.git'))) return realpathSync(folder);
  return path.dirname(folder) === folder ? null : checkoutOf(path.dirname(folder));
}

/** The commit a name stands for, or null. */
export async function commitOf(folder: string, name: string): Promise<string | null> {
  return line(await git(folder, ['rev-parse', '-q', '--verify', '--end-of-options', `${name}^{commit}`], { ok: [0, 1] })) || null;
}

/** Whether `commit` is `tip` or one of its forebears. */
export async function contains(folder: string, tip: string, commit: string): Promise<boolean> {
  return (await git(folder, ['merge-base', '--is-ancestor', commit, tip], { ok: [0, 1] })).code === 0;
}

export async function count(folder: string, ...range: string[]): Promise<number> {
  return Number(line(await git(folder, ['rev-list', '--count', ...range, '--'])));
}

/** Two names that this folder's file system takes for one file get the same spelling: macOS and Windows do not tell cases apart. */
export async function spelling(folder: string): Promise<(file: string) => string> {
  const ignoresCase = line(await git(folder, ['config', '--type=bool', '--get', 'core.ignorecase'], { ok: [0, 1] })) === 'true';
  return (file) => {
    const composed = process.platform === 'darwin' ? file.normalize('NFC') : file;
    return ignoresCase ? composed.toLowerCase() : composed;
  };
}
