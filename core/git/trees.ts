import { existsSync } from 'node:fs';
import type { Tree, Worktree } from '../../protocol/git.ts';
import { remoteState } from './exchange.ts';
import { changes, contains, count } from './look.ts';
import { git, line } from './run.ts';
import { worktrees } from './worktree.ts';

/** Every worktree with how it stands. Four are read at once. */
export async function listTrees(folder: string, base: string | null): Promise<Tree[]> {
  const all = await worktrees(folder);
  const found: Tree[] = [];
  const next = all.entries();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const [at, tree] of next) found[at] = await readTree(tree, at === 0, base);
    }),
  );
  return found;
}

async function readTree(tree: Worktree, main: boolean, base: string | null): Promise<Tree> {
  const { folder, branch, head } = tree;
  if (!existsSync(folder)) return { ...tree, main, missing: true, changed: null, remote: null, behindBase: null, at: null };
  const orNull = <T>(work: Promise<T>): Promise<T | null> => work.catch(() => null);
  const isBorn = head !== null && !/^0+$/.test(head);
  const [changed, remote, behindBase, landed, at] = await Promise.all([
    orNull(changes(folder).then((list) => list.length)),
    branch && isBorn ? orNull(remoteState(folder, branch)) : null,
    base && isBorn ? orNull(count(folder, base, `^${head}`)) : null,
    base && isBorn ? orNull(contains(folder, base, head)) : null,
    isBorn ? orNull(git(folder, ['-c', 'log.showSignature=false', 'log', '-1', '--format=%ct', head, '--']).then((answer) => Number(line(answer)) * 1000)) : null,
  ]);
  return { ...tree, main, missing: false, changed, remote, behindBase, landed: landed ?? false, at };
}
