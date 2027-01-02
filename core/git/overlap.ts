import { existsSync } from 'node:fs';
import type { Overlap } from '../../protocol/git.ts';
import { commitOf } from './look.ts';
import { commitTree, stateOf } from './states.ts';
import { git, line, list } from './run.ts';
import { worktrees } from './worktree.ts';

/** shortcut: more are not looked at, and nobody is told: each costs a look through its folder. What was found kept by its state, once somebody has so many. */
const mostTrees = 20;
const mostFiles = 50;

const clashesOf = async (top: string, one: string, other: string): Promise<string[]> =>
  list(await git(top, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', one, other], { ok: [0, 1] })).slice(1).filter(Boolean);

/**
 * Which files several worktrees have changed since they left `base`, and which of them do not fit together or into it, as they lie there now and not only as
 * they were committed. Nothing is changed: only objects that nobody refers to are written, as for the states before a turn.
 */
export async function overlapOf(top: string, base: string | null, mayOpen: (folder: string) => boolean = () => true): Promise<Overlap> {
  const into = base && (await commitOf(top, base));
  const none: Overlap = { into: null, trees: [], files: [], more: 0 };
  if (!base || !into) return none;
  const all = (await worktrees(top)).filter(({ folder, head }) => head !== null && !/^0+$/.test(head) && mayOpen(folder) && existsSync(folder)).slice(0, mostTrees);
  const found: { folder: string; branch: string | null; commit: string; files: Set<string> }[] = [];
  for (const { folder, branch, head } of all) {
    const ground = line(await git(top, ['merge-base', into, head!], { ok: [0, 1] }));
    if (!ground) continue;
    const { tree } = await stateOf({ top: folder, within: '' });
    const files = new Set(list(await git(top, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', ground, tree])));
    if (files.size > 0) found.push({ folder, branch, files, commit: await commitTree(top, tree, [head!], { at: 0 }) });
  }

  const shared = [...new Set(found.flatMap(({ files }) => [...files]))].map((path) => ({ path, in: found.flatMap(({ files }, at) => (files.has(path) ? [at] : [])), clash: false, base: [] as number[] }));
  const byPath = new Map(shared.map((one) => [one.path, one]));
  const clash = (path: string, base?: number) => {
    const one = byPath.get(path);
    if (!one) return;
    one.clash = true;
    if (base !== undefined) one.base.push(base);
  };
  for (const [at, one] of found.entries()) {
    for (const path of await clashesOf(top, into, one.commit)) clash(path, at);
    for (const other of found.slice(at + 1)) {
      if (![...one.files].some((path) => other.files.has(path))) continue;
      for (const path of await clashesOf(top, one.commit, other.commit)) if (one.files.has(path) && other.files.has(path)) clash(path);
    }
  }
  const told = shared.filter((one) => one.clash || one.in.length > 1).sort((a, b) => Number(b.clash) - Number(a.clash) || b.in.length - a.in.length || a.path.localeCompare(b.path));
  return { into: base, trees: found.map(({ folder, branch, files }) => ({ folder, branch, files: files.size })), files: told.slice(0, mostFiles), more: Math.max(0, told.length - mostFiles) };
}
