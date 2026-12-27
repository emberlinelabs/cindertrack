import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { commitAll, commitOnly } from '../commit.ts';
import { look as seeAll } from '../../goals/tree.ts';
import { look } from '../look.ts';
import { Stop, type Stuck } from '../stuck.ts';
import { commit, configure, hook, newFolder, newRepository, put, read, replaceGit, sh } from './repositories.ts';

const order = { branch: 'main', message: 'the goal', large: [] as string[] };
const odd = ['with space.txt', 'quote\'s "both".txt', 'new\nline.txt', 'Café menu/né è.txt', '-dash.txt', ':(top)magic.txt', '*.txt', 'back\\slash.txt'];
/** What is stuck, for a promise that must be. */
async function stuck(work: Promise<unknown>): Promise<Stuck> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Stop, String(error));
    return error.stuck;
  }
  assert.fail('it was not stuck');
}
const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall', '--ignored=no');
const filesOf = (folder: string, commit = 'HEAD') => sh(folder, 'diff-tree', '-r', '-z', '--root', '--no-commit-id', '--name-only', commit).split('\0').filter(Boolean).sort();

test('the whole folder: new, changed, deleted, a changed mode and odd names, in one commit; ignored files stay out', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'gone.txt': 'x', 'run.sh': 'x', '.gitignore': '*.secret\n' });
  const before = sh(folder, 'rev-parse', 'HEAD');
  for (const name of odd) put(folder, name, name);
  put(folder, 'a.txt', 'two\n');
  put(folder, 'my.secret', 's');
  rmSync(path.join(folder, 'gone.txt'));
  chmodSync(path.join(folder, 'run.sh'), 0o755);
  const id = await commitAll(folder, { ...order, message: '#12 first line\n\n# not a comment' });
  assert.equal(id, sh(folder, 'rev-parse', 'HEAD'));
  assert.equal(sh(folder, 'rev-parse', 'HEAD^'), before);
  assert.deepEqual(filesOf(folder), [...odd, 'a.txt', 'gone.txt', 'run.sh'].sort());
  assert.equal(sh(folder, 'log', '-1', '--format=%B').trim(), '#12 first line\n\n# not a comment');
  assert.equal(status(folder), '');
  assert.equal(await commitAll(folder, order), id, 'nothing new: no empty commit');
});

test('all of a folder, but only as it was proven', async () => {
  const folder = newRepository({ 'a.txt': 'one\n' });
  put(folder, 'a.txt', 'two\n');
  put(folder, 'new café.txt', 'x\n');
  const { tree } = await seeAll(folder, sh(folder, 'rev-parse', 'HEAD'));
  put(folder, 'late.txt', 'x\n');
  assert.deepEqual(await stuck(commitAll(folder, { ...order, tree })), { kind: 'unproven', files: [''] });
  assert.equal(sh(folder, 'log', '--format=%s'), 'first');
  rmSync(path.join(folder, 'late.txt'));
  const commit = await commitAll(folder, { ...order, tree });
  assert.equal(sh(folder, 'rev-parse', `${commit}^{tree}`), tree);
});

test('only the goal\'s files: what the person changed stays changed, what they had staged stays staged', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'gone.txt': 'x', 'mine.txt': 'one\n', 'staged.txt': 'one\n', 'run.sh': 'x', '.gitignore': '*.secret\n' });
  put(folder, 'staged.txt', 'staged\n');
  put(folder, 'new-staged.txt', 'staged\n');
  sh(folder, 'add', 'staged.txt', 'new-staged.txt');
  put(folder, 'staged.txt', 'staged and changed again\n');
  put(folder, 'mine.txt', 'mine\n');
  put(folder, 'mine-new.txt', 'mine\n');
  put(folder, 'my.secret', 'mine');
  put(folder, 'a.txt', 'two\n');
  sh(folder, 'add', 'a.txt');
  for (const name of odd) put(folder, name, name);
  rmSync(path.join(folder, 'gone.txt'));
  chmodSync(path.join(folder, 'run.sh'), 0o755);
  const theirs = 'A  new-staged.txt\n M mine.txt\nMM staged.txt\n?? mine-new.txt'.split('\n').sort();
  await commitOnly(folder, ['a.txt', 'gone.txt', 'run.sh', 'my.secret', 'never-there.txt', ...odd], order);
  assert.deepEqual(filesOf(folder), [...odd, 'a.txt', 'gone.txt', 'run.sh'].sort());
  assert.deepEqual(status(folder).split('\n').sort(), theirs);
  assert.equal(sh(folder, 'show', ':staged.txt'), 'staged');
  assert.equal(read(folder, 'staged.txt'), 'staged and changed again\n');
  assert.equal(read(folder, 'mine.txt'), 'mine\n');
  const head = sh(folder, 'rev-parse', 'HEAD');
  assert.equal(await commitOnly(folder, ['a.txt'], order), head, 'nothing of the goal is open: no commit');
});

test('a name an agent gives in other Unicode parts is the same file', { skip: process.platform !== 'darwin' }, async () => {
  const folder = newRepository();
  put(folder, 'café.txt'.normalize('NFC'), 'x');
  await commitOnly(folder, ['café.txt'.normalize('NFD')], order);
  assert.equal(status(folder), '');
});

test('a goal\'s file that is staged in another version is not committed: that version would be lost', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'staged\n');
  sh(folder, 'add', 'a.txt');
  put(folder, 'a.txt', 'later\n');
  assert.deepEqual(await stuck(commitOnly(folder, ['a.txt'], order)), { kind: 'dirty', why: 'staged', files: ['a.txt'], folder });
  assert.equal(sh(folder, 'show', ':a.txt'), 'staged');
});

test('a failing hook: its words, no commit, and the index of the person as it was', async () => {
  const folder = newRepository();
  put(folder, 'mine.txt', 'mine');
  sh(folder, 'add', 'mine.txt');
  put(folder, 'new.txt', 'x');
  const before = [sh(folder, 'rev-parse', 'HEAD'), status(folder)];
  hook(folder, 'pre-commit', 'echo "lint: no" >&2; exit 1');
  assert.deepEqual(await stuck(commitOnly(folder, ['new.txt'], order)), { kind: 'hook', hook: 'commit', said: 'lint: no' });
  assert.deepEqual([sh(folder, 'rev-parse', 'HEAD'), status(folder)], before);
  assert.equal((await stuck(commitAll(folder, order))).kind, 'hook');
});

test('a hook that rewrites the goal\'s file leaves nothing staged behind', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'two\n');
  hook(folder, 'pre-commit', 'echo formatted > a.txt; git add a.txt');
  await commitOnly(folder, ['a.txt'], order);
  assert.equal(sh(folder, 'show', 'HEAD:a.txt'), 'formatted');
  assert.equal(status(folder), '');
});

test('a new file over 50 MB is named, and committed only when the person agreed to it', async () => {
  const folder = newRepository();
  writeFileSync(path.join(folder, 'big.bin'), '');
  truncateSync(path.join(folder, 'big.bin'), 50 * 1024 * 1024 + 1);
  writeFileSync(path.join(folder, 'fits.bin'), '');
  truncateSync(path.join(folder, 'fits.bin'), 50 * 1024 * 1024);
  const large = { kind: 'dirty', why: 'large', files: ['big.bin'], folder } as const;
  assert.deepEqual(await stuck(commitAll(folder, order)), large);
  assert.deepEqual(await stuck(commitOnly(folder, ['big.bin'], order)), large);
  assert.equal(status(folder), '?? big.bin\n?? fits.bin', 'nothing was staged');
  await commitAll(folder, { ...order, large: ['big.bin'] });
  assert.equal(status(folder), '');
});

test('before the first commit it makes one', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'goal.txt', 'x');
  put(folder, 'mine.txt', 'mine');
  assert.deepEqual(await stuck(commitOnly(folder, ['no.txt'], order)), { kind: 'gone', what: 'commit', name: folder });
  await commitOnly(folder, ['goal.txt'], order);
  assert.deepEqual(filesOf(folder), ['goal.txt']);
  assert.equal(status(folder), '?? mine.txt');
});

test('no branch, a merge, a rebase, a folder that is gone: refused, nothing changed', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'open\n');
  sh(folder, 'checkout', '-q', '--detach');
  assert.deepEqual(await stuck(commitAll(folder, order)), { kind: 'gone', what: 'branch', name: folder });
  sh(folder, 'checkout', '-q', 'main');
  sh(folder, 'checkout', '-q', '--', '.');
  sh(folder, 'checkout', '-q', '-b', 'other');
  assert.deepEqual(await stuck(commitAll(folder, order)), { kind: 'gone', what: 'branch', name: 'main' }, 'the person went to another branch');
  commit(folder, 'other', { 'a.txt': 'other\n' });
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'main', { 'a.txt': 'main\n' });
  assert.throws(() => sh(folder, 'merge', 'other'));
  assert.deepEqual(await stuck(commitAll(folder, order)), { kind: 'conflict', files: ['a.txt'] });
  put(folder, 'a.txt', 'solved\n');
  sh(folder, 'add', 'a.txt');
  assert.deepEqual(await stuck(commitOnly(folder, ['a.txt'], order)), { kind: 'dirty', why: 'busy', files: ['merge'], folder });
  sh(folder, 'merge', '--abort');
  assert.throws(() => sh(folder, 'rebase', 'other'));
  assert.equal((await stuck(commitAll(folder, order))).kind, 'conflict');
  sh(folder, 'rebase', '--abort');

  // Its .git is gone and the folder around it is a repository too: that one must not be touched.
  const around = newRepository();
  mkdirSync(path.join(around, 'inside'));
  put(around, 'inside/x.txt', 'x');
  assert.equal(await look(path.join(around, 'inside')), null);
  assert.deepEqual(await stuck(commitAll(path.join(around, 'inside'), order)), { kind: 'gone', what: 'folder', name: path.join(around, 'inside') });
  assert.equal((await stuck(commitAll(path.join(around, 'no'), order))).kind, 'gone');
});

test('a repository inside, and a submodule with work of its own, are named: a commit would not hold them', async () => {
  const folder = newRepository();
  put(folder, 'clone/x.txt', 'x');
  sh(path.join(folder, 'clone'), 'init', '-q');
  assert.deepEqual(await stuck(commitAll(folder, order)), { kind: 'dirty', why: 'repository', files: ['clone/'], folder });
  rmSync(path.join(folder, 'clone'), { recursive: true });

  sh(folder, 'submodule', 'add', '-q', newRepository(), 'part');
  await commitAll(folder, order);
  put(folder, 'part/a.txt', 'changed inside\n');
  assert.deepEqual(await stuck(commitAll(folder, order)), { kind: 'dirty', why: 'repository', files: ['part'], folder });
  sh(path.join(folder, 'part'), 'commit', '-qam', 'inside');
  await commitAll(folder, order);
  assert.equal(sh(folder, 'rev-parse', 'HEAD:part'), sh(path.join(folder, 'part'), 'rev-parse', 'HEAD'));
});

test('without git-lfs, files that need it are not committed as they are', async () => {
  const folder = newRepository({ '.gitattributes': '*.bin filter=lfs\n' });
  configure('[filter "lfs"]\n\tclean = no-git-lfs clean -- %f\n\tsmudge = no-git-lfs smudge -- %f\n\trequired = true\n');
  put(folder, 'x.bin', 'x');
  const before = sh(folder, 'rev-parse', 'HEAD');
  await assert.rejects(commitAll(folder, order), /no-git-lfs/);
  await assert.rejects(commitOnly(folder, ['x.bin'], order), /no-git-lfs/);
  assert.equal(sh(folder, 'rev-parse', 'HEAD'), before);
  assert.equal(statSync(path.join(folder, 'x.bin')).size, 1);
  assert.equal(existsSync(path.join(folder, '.git', 'index.lock')), false);
});

test('a commit begun before a crash that ends while this one looks: found, not made twice and not missed', async () => {
  for (const moment of ['status', 'commit']) {
    for (const how of ['all', 'only']) {
      const folder = newRepository();
      const before = sh(folder, 'rev-parse', 'HEAD');
      put(folder, 'a.txt', 'goal\n');
      sh(folder, 'add', '-A');
      const flag = path.join(newFolder(), 'flag');
      const restore = replaceGit(`case "$*" in *" ${moment} "*) [ -e '${flag}' ] || { touch '${flag}'; "$GIT" commit -q -m "the goal"; };; esac; exec "$GIT" "$@"`);
      try {
        const id = await (how === 'all' ? commitAll(folder, order) : commitOnly(folder, ['a.txt'], order));
        assert.notEqual(id, before, `${moment} ${how}`);
        assert.equal(id, sh(folder, 'rev-parse', 'HEAD'));
      } finally {
        restore();
      }
      assert.equal(sh(folder, 'rev-list', '--count', 'HEAD'), '2', `${moment} ${how}`);
    }
  }
});
