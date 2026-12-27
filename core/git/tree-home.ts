import type { TreeHome } from '../../protocol/git.ts';
import { type AtWork, mustRest } from './branches.ts';
import { changes, commitOf, contains, ready } from './look.ts';
import { bringUp } from './merge.ts';
import { git, inTurn, line, list } from './run.ts';
import { Stop } from './stuck.ts';
import { worktrees } from './worktree.ts';

/** Where a worktree goes back to: the branch the main checkout is on. */
async function wayHome(folder: string) {
  const { branch, head } = await ready(folder);
  const [main] = await worktrees(folder);
  if (!head) throw new Stop({ kind: 'gone', what: 'commit', name: folder });
  if (!main?.branch || main.folder === folder || main.branch === branch) throw new Stop({ kind: 'gone', what: 'into', name: main?.branch ?? '' });
  const into = await commitOf(folder, `refs/heads/${main.branch}`);
  if (!into) throw new Stop({ kind: 'gone', what: 'into', name: main.branch });
  return { branch, head, main: main.folder, name: main.branch, into };
}

async function merged(folder: string, into: string, head: string): Promise<{ tree: string; conflicts: string[] }> {
  const [tree = '', ...conflicts] = list(await git(folder, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', into, head], { ok: [0, 1] })).filter(Boolean);
  return { tree, conflicts: [...new Set(conflicts)] };
}

/** What a worktree would bring to the branch of the main checkout. Nothing is changed. */
export async function homeOf(folder: string): Promise<TreeHome> {
  const { branch, head, name, into } = await wayHome(folder);
  const { conflicts } = await merged(folder, into, head);
  const commits = list(await git(folder, ['-c', 'log.showSignature=false', 'log', '-z', '--reverse', '--no-merges', '--format=%B', head, `^${into}`, '--'])).map((one) => one.trim()).filter(Boolean);
  const open = (await changes(folder)).map((change) => change.path);
  const message = commits.length === 1 ? commits[0]! : [branch, commits.map((one) => `- ${one.split('\n', 1)[0]}`).join('\n')].filter(Boolean).join('\n\n');
  return { branch, commit: head, into: name, commits: commits.length, conflicts, open, message };
}

/**
 * Brings the commits of a worktree to the branch of the main checkout, all of them or as one. It is made beside and only then put there, so that a conflict or a
 * file in the way leaves both as they were. `commit`: what the person saw.
 */
export async function bringHome(folder: string, order: { commit: string; into: string; how: 'merge' | 'squash'; message: string }, atWork: AtWork): Promise<{ commit: string }> {
  const { branch, head, main, name, into } = await wayHome(folder);
  if (head !== order.commit || name !== order.into) throw new Stop({ kind: 'refused', said: `"${branch}" or "${name}" has changed since. Look at it again.` });
  const open = (await changes(folder)).filter((change) => change.kind !== 'untracked').map((change) => change.path);
  if (open.length > 0) throw new Stop({ kind: 'dirty', why: 'open', files: open, folder });
  let commit = head;
  if (order.how === 'squash' || !(await contains(folder, head, into))) {
    const { tree, conflicts } = await merged(folder, into, head);
    if (conflicts.length > 0) throw new Stop({ kind: 'conflict', files: conflicts, with: name });
    const isSigned = line(await git(folder, ['config', '--type=bool', '--get', 'commit.gpgSign'], { ok: [0, 1] })) === 'true';
    const words = order.how === 'squash' ? order.message : `Merge branch '${branch}' into ${name}`;
    commit = await inTurn(folder, async (write) => line(await write(folder, ['commit-tree', ...(isSigned ? ['-S'] : []), '-p', into, ...(order.how === 'merge' ? ['-p', head] : []), '-F', '-', tree], { input: words })));
  }
  const here = await bringUp(main, name, commit, async () => mustRest(main, atWork), false);
  if (here.state === 'up') return { commit };
  if (here.state === 'left' && (here.why === 'open' || here.why === 'untracked')) throw new Stop({ kind: 'dirty', why: here.why, files: here.files, folder: main });
  throw new Stop({ kind: 'git', said: here.state === 'left' ? here.said || here.why : name });
}
