import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overlapOf } from '../overlap.ts';
import { worktrees } from '../worktree.ts';
import { commit, newFolder, newRepository, put, sh } from './repositories.ts';

const lines = (...changed: [number, string][]) => `${Array.from({ length: 20 }, (_, n) => changed.find(([at]) => at === n)?.[1] ?? `line ${n}`).join('\n')}\n`;
function beside(top: string, branch: string): string {
  const folder = `${newFolder(branch)}/tree`;
  sh(top, 'worktree', 'add', '-q', '-b', branch, folder);
  return folder;
}
const told = ({ files, trees }: Awaited<ReturnType<typeof overlapOf>>) => files.map(({ path, in: its, clash, base }) => [path, its.map((at) => trees[at]!.branch), clash, base.map((at) => trees[at]!.branch)]);

test('a file that two worktrees change is told, and whether both versions fit together: also what is not committed yet', async () => {
  const top = newRepository({ 'auth.ts': lines(), 'list.css': lines(), 'alone.ts': 'a\n' });
  const [one, two, three] = ['one', 'two', 'three'].map((branch) => beside(top, branch)) as [string, string, string];
  commit(one, 'mine', { 'auth.ts': lines([3, 'mine']), 'list.css': lines([1, 'top']) });
  put(two, 'auth.ts', lines([3, 'theirs']));
  commit(two, 'low', { 'list.css': lines([18, 'low']) });
  put(two, 'auth.ts', lines([3, 'theirs, and not committed']));
  put(three, 'alone.ts', 'b\n');
  const before = sh(two, 'status', '--porcelain');
  const overlap = await overlapOf(top, 'main');
  assert.deepEqual(told(overlap), [['auth.ts', ['one', 'two'], true, []], ['list.css', ['one', 'two'], false, []]]);
  assert.deepEqual(overlap.trees.map(({ branch, files }) => [branch, files]), [['one', 2], ['two', 2], ['three', 1]]);
  assert.equal(sh(two, 'status', '--porcelain'), before, 'nothing of it was touched');
  assert.equal((await worktrees(top)).length, 4);
});

test('what would not fit into the base stands there too, with a single worktree as well', async () => {
  const top = newRepository({ 'a.ts': lines(), 'b.ts': lines() });
  const one = beside(top, 'one');
  commit(one, 'mine', { 'a.ts': lines([3, 'mine']), 'b.ts': lines([3, 'mine']) });
  commit(top, 'theirs', { 'a.ts': lines([3, 'theirs']) });
  assert.deepEqual(told(await overlapOf(top, 'main')), [['a.ts', ['one'], true, ['one']]]);
});

test('one without changes, one that is gone and a checkout without a commit are in nobody\'s way', async () => {
  const top = newRepository({ 'a.ts': 'x\n' });
  beside(top, 'idle');
  const gone = beside(top, 'gone');
  const { rmSync } = await import('node:fs');
  rmSync(gone, { recursive: true });
  put(top, 'a.ts', 'by the person\n');
  const one = beside(top, 'one');
  put(one, 'a.ts', 'by the agent\n');
  assert.deepEqual(told(await overlapOf(top, 'main')), [['a.ts', ['main', 'one'], true, []]]);
  assert.deepEqual(await overlapOf(top, null), { into: null, trees: [], files: [], more: 0 }, 'without a base nobody can say what is whose');
});
