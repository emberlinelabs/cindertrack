import type { Base } from '../../protocol/git.ts';
import { Refusal } from '../refusal.ts';
import { emptyTree } from './diff.ts';
import { commitOf } from './look.ts';
import { git, line } from './run.ts';

export type { Base };

const usual = ['main', 'master', 'develop'];

/** The branch to compare with when nobody has chosen one, by its full name; null when there is none. */
export async function defaultBase(folder: string): Promise<string | null> {
  const all = String((await git(folder, ['for-each-ref', '--format=%(refname)%(if)%(symref)%(then) %(end)', 'refs/heads', 'refs/remotes'])).out)
    .split('\n')
    // One that only stands for another, such as origin/HEAD.
    .filter((name) => name && !name.endsWith(' '));
  const here = usual.map((name) => `refs/heads/${name}`);
  const there = usual.flatMap((name) => all.filter((ref) => ref.startsWith('refs/remotes/') && ref.split('/').slice(3).join('/') === name));
  return [...here, ...there].find((name) => all.includes(name)) ?? all[0] ?? null;
}

/** `asked`: nothing for the last commit, a commit's whole id, or a branch by its full name, which counts from where the two parted. */
export async function baseOf(folder: string, asked?: string): Promise<Base> {
  const head = await commitOf(folder, 'HEAD');
  if (!asked) return { from: head ?? (await emptyTree(folder)), branch: null, fell: false };
  if (/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(asked)) {
    // Before the first commit this is what the page was given to compare with. It is no commit.
    if (asked === (await emptyTree(folder))) return { from: asked, branch: null, fell: false };
    const commit = await commitOf(folder, asked);
    if (!commit) throw new Refusal(404, 'not-found', 'There is no such commit.');
    return { from: commit, branch: null, fell: false };
  }
  // Also a tag or an expression such as "main~3" is no branch.
  if (!(await isBranch(folder, asked))) throw new Refusal(400, 'not-understood', 'That is neither a branch nor a commit.');
  const isThere = await commitOf(folder, asked);
  const branch = isThere ? asked : await defaultBase(folder);
  const tip = branch && (await commitOf(folder, branch));
  if (!tip) return { from: head ?? (await emptyTree(folder)), branch: null, fell: true };
  // Without a common forebear all of the branch is different.
  const parted = head && line(await git(folder, ['merge-base', head, tip], { ok: [0, 1] })).split('\n')[0];
  return { from: parted || tip, branch, fell: !isThere };
}

export const isBranch = async (folder: string, name: string): Promise<boolean> =>
  /^refs\/(heads|remotes)\//.test(name) && (await git(folder, ['check-ref-format', name], { ok: [0, 1] })).code === 0;
