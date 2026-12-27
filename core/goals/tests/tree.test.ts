import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { replaceGit } from '../../git/tests/repositories.ts';
import { headOf, look } from '../tree.ts';

function folderFor(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'tree-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function repository(t: TestContext) {
  const folder = folderFor(t);
  const git = (...words: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...words], { encoding: 'utf8' });
  const write = (name: string, text: string) => writeFileSync(path.join(folder, name), text);
  git('init', '-q');
  write('.gitignore', 'out\n');
  write('a.txt', 'one\ntwo\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  return { folder, git, write };
}

test('the tree changes with every file Git knows or would take, and not with a commit or an ignored file', async (t) => {
  const { folder, git, write } = repository(t);
  const base = await headOf(folder);
  const treeNow = async () => (await look(folder, base)).tree;
  const first = await treeNow();
  write('out', 'built');
  assert.equal(await treeNow(), first, 'ignored');
  write('a.txt', 'one\nTWO\n');
  const second = await treeNow();
  assert.notEqual(second, first, 'changed');
  write('new.txt', 'x\n');
  const third = await treeNow();
  assert.notEqual(third, second, 'a new file');
  git('add', '-A');
  git('commit', '-qm', 'second');
  assert.equal(await treeNow(), third, 'a commit changes no file');
  git('checkout', '-q', base!, '--', '.');
  rmSync(path.join(folder, 'new.txt'));
  assert.equal(await treeNow(), first, 'taken back');
});

test('looking leaves the index and the objects of the person as they were', async (t) => {
  const { folder, git, write } = repository(t);
  write('a.txt', 'staged\n');
  git('add', 'a.txt');
  write('a.txt', 'not staged\n');
  write('new.txt', 'x\n');
  const index = readFileSync(path.join(folder, '.git/index'));
  const objects = readdirSync(path.join(folder, '.git/objects'), { recursive: true }).length;
  await look(folder, await headOf(folder));
  assert.deepEqual(readFileSync(path.join(folder, '.git/index')), index);
  assert.equal(readdirSync(path.join(folder, '.git/objects'), { recursive: true }).length, objects);
});

test('a change of the same length in the same moment is seen', async (t) => {
  const { folder, git, write } = repository(t);
  const at = new Date(1_700_000_000_000);
  const base = await headOf(folder);
  write('a.txt', 'one\n111\n');
  utimesSync(path.join(folder, 'a.txt'), at, at);
  git('add', '-A');
  utimesSync(path.join(folder, '.git/index'), at, at);
  const before = await look(folder, base);
  write('a.txt', 'one\n222\n');
  utimesSync(path.join(folder, 'a.txt'), at, at);
  assert.notEqual((await look(folder, base)).tree, before.tree);
});

test('changed files are told against the commit it began with, committed or not', async (t) => {
  const { folder, git, write } = repository(t);
  const base = await headOf(folder);
  write('a.txt', 'one\nzwei\ndrei\n');
  git('commit', '-qam', 'second');
  write('with space.txt', 'x\n');
  rmSync(path.join(folder, '.gitignore'));
  const blob = (name: string) => `100644 ${git('hash-object', name).trim()}`;
  assert.deepEqual((await look(folder, base)).files, [
    { path: '.gitignore', added: 0, removed: 1, id: `000000 ${'0'.repeat(40)}` },
    { path: 'a.txt', added: 2, removed: 1, id: blob('a.txt') },
    { path: 'with space.txt', added: 1, removed: 0, id: blob('with space.txt') },
  ]);
});

test('a repository without a commit has no base, and all its files are new', async (t) => {
  const folder = folderFor(t);
  execFileSync('git', ['init', '-q', folder]);
  writeFileSync(path.join(folder, 'a.txt'), 'x\n');
  assert.equal(await headOf(folder), null);
  assert.deepEqual((await look(folder, null)).files?.map(({ id, ...file }) => file), [{ path: 'a.txt', added: 1, removed: 0 }]);
});

test('without Git the newest change and the number of files tell, and the size of the change is unknown', async (t) => {
  const folder = folderFor(t);
  mkdirSync(path.join(folder, 'deep'));
  writeFileSync(path.join(folder, 'deep/a.txt'), 'x');
  const first = await look(folder, null);
  assert.equal(first.files, null);
  assert.equal((await look(folder, null)).tree, first.tree);
  writeFileSync(path.join(folder, 'b.txt'), 'x');
  const second = await look(folder, null);
  assert.notEqual(second.tree, first.tree);
  utimesSync(path.join(folder, 'b.txt'), new Date(), new Date(Date.now() + 60_000));
  assert.notEqual((await look(folder, null)).tree, second.tree);
});

/** How many files each look has put into its store of objects before it wrote its tree, and the KB of them. */
async function copied(t: TestContext, work: () => Promise<unknown>): Promise<[number, number][]> {
  const log = path.join(folderFor(t), 'log');
  const restore = replaceGit(`case "$GIT_INDEX_FILE $*" in */index\\ *write-tree*) echo "$(find "$GIT_OBJECT_DIRECTORY" -type f | wc -l) $(du -sk "$GIT_OBJECT_DIRECTORY" | cut -f1)" >> '${log}';; esac; exec "$GIT" "$@"`);
  try {
    await work();
  } finally {
    restore();
  }
  return readFileSync(log, 'utf8').trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number) as [number, number]);
}

test('a look copies only what was written since the last one, and never a large file', async (t) => {
  const { folder, git, write } = repository(t);
  const base = await headOf(folder);
  for (let n = 0; n < 40; n++) write(`new ${n}.txt`, `${n}\n`);
  write('dump.bin', '');
  truncateSync(path.join(folder, 'dump.bin'), 60_000_000);
  const looks: Awaited<ReturnType<typeof look>>[] = [];
  const counts = await copied(t, async () => {
    looks.push(await look(folder, base), await look(folder, base));
    write('new 7.txt', 'other\nlines\n');
    looks.push(await look(folder, base));
  });
  assert.deepEqual(counts.map(([files]) => files), [40, 0, 1]);
  assert.ok(counts[0]![1] < 1000, `${counts[0]![1]} KB`);
  assert.deepEqual(looks[1], looks[0]);
  const by = (name: string) => looks[2]!.files!.find((file) => file.path === name)!;
  assert.deepEqual([by('new 7.txt').added, by('new 8.txt').added, by('dump.bin')], [2, 1, { path: 'dump.bin', added: 0, removed: 0, id: `100644 ${git('hash-object', 'dump.bin').trim()}` }]);

  const later = git('commit-tree', '-m', 'x', git('write-tree').trim()).trim();
  write('a.txt', 'one\nzwei\n');
  await look(folder, base);
  assert.deepEqual((await look(folder, later)).files, (await look(folder, base)).files, 'also against another commit');
});

test('the tree is the one Git itself would commit, whatever stands in the folder', async (t) => {
  const { folder, git, write } = repository(t);
  const at = (name: string) => path.join(folder, name);
  for (const name of ['gone.txt', 'turns', 'moved.txt', 'run.sh', 'both.txt', 'forced']) write(name, `${name}\n`);
  mkdirSync(at('sub'));
  write('sub/x', 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'more');
  git('checkout', '-qb', 'other');
  write('both.txt', 'theirs\n');
  git('commit', '-qam', 'theirs');
  git('checkout', '-q', '-');
  write('both.txt', 'ours\n');
  git('commit', '-qam', 'ours');
  const base = await headOf(folder);
  assert.throws(() => git('merge', 'other'));

  const same = async (what: string) => {
    const seen = await look(folder, base);
    const index = readFileSync(at('.git/index'));
    git('add', '-A');
    const tree = git('write-tree').trim();
    writeFileSync(at('.git/index'), index);
    assert.equal(seen.tree, tree, what);
    assert.deepEqual((await look(folder, base)).files, seen.files, `${what}, again`);
  };
  await same('a conflict');
  rmSync(at('gone.txt'));
  rmSync(at('turns'));
  mkdirSync(at('turns'));
  write('turns/into a folder', '1\n');
  rmSync(at('sub'), { recursive: true });
  write('sub', 'into a file\n');
  renameSync(at('moved.txt'), at('ümlaut \n line'));
  chmodSync(at('run.sh'), 0o755);
  symlinkSync('nowhere', at('link'));
  await same('files, folders and links');
  write('.gitignore', 'out\nlink\n');
  write('sub', 'again\n');
  await same('ignored since');
  git('init', '-q', 'inner');
  assert.ok((await look(folder, base)).files, 'a repository without a commit');
  assert.ok(existsSync(at('inner/.git')));
  write('inner/y', 'y\n');
  execFileSync('git', ['-C', at('inner'), 'add', '-A']);
  execFileSync('git', ['-C', at('inner'), '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'inner']);
  await same('a repository in it');
});

test('a file in a folder nobody may read counts as it was, and the others are still told', { skip: process.getuid?.() === 0 }, async (t) => {
  const { folder, git, write } = repository(t);
  mkdirSync(path.join(folder, 'closed'));
  write('closed/b.txt', 'one\n');
  git('add', '-A');
  git('commit', '-qm', 'second');
  const base = await headOf(folder);
  write('a.txt', 'one\n');
  const open = await look(folder, base);
  chmodSync(path.join(folder, 'closed'), 0o000);
  try {
    assert.deepEqual(await look(folder, base), open);
    assert.deepEqual(open.files?.map((file) => file.path), ['a.txt']);
  } finally {
    chmodSync(path.join(folder, 'closed'), 0o755);
  }
});
