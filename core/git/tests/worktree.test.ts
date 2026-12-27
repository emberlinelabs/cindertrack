import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Stop, type Stuck } from '../stuck.ts';
import { makeWorktree, openWorktree, removeWorktree, wouldLose, worktrees } from '../worktree.ts';
import { commit, configure, hook, newFolder, newRepository, put, read, replaceGit, sh, temporary } from './repositories.ts';

async function stuck(work: Promise<unknown>): Promise<Stuck> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Stop, String(error));
    return error.stuck;
  }
  assert.fail('it was not stuck');
}

const make = (project: string, more: Partial<Parameters<typeof makeWorktree>[0]> = {}) => makeWorktree({ project, home: path.join(temporary, 'home'), title: 'Sửa đường dẫn: "x"/y', base: null, ...more });

test('a worktree of its own, on a branch of its own, from the commit it was given', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'apps/web/b.txt': 'one\n' }, 'Café of mine');
  const base = sh(folder, 'rev-parse', 'HEAD');
  commit(folder, 'later', { 'a.txt': 'later\n' });
  put(folder, 'open.txt', 'mine\n');
  const made = await make(path.join(folder, 'apps/web'), { base });
  assert.match(made.branch, /^bugfix\/sua-duong-dan-x-y-[a-z0-9]{4}$/);
  assert.equal(made.folder, path.join(temporary, 'home/worktrees', `cafe-of-mine-${made.branch.split('/')[1]}`));
  assert.deepEqual({ ...made, folder: '', branch: '' }, { folder: '', branch: '', base, from: 'main', copied: [], notCopied: [] });
  assert.equal(sh(made.folder, 'rev-parse', 'HEAD'), base);
  assert.equal(read(made.folder, 'a.txt'), 'one\n');
  assert.deepEqual(readdirSync(made.folder).sort(), ['.git', 'a.txt', 'apps']);
  assert.equal(statSync(path.join(temporary, 'home/worktrees')).mode & 0o777, 0o700);
  assert.equal(sh(folder, 'status', '--porcelain'), '?? open.txt');
  assert.match((await make(folder, { title: '修复' })).branch, /^feat\/goal-[a-z0-9]{4}$/);
  assert.match((await make(folder, { title: 'x'.repeat(300) })).branch, /^feat\/x{40}-[a-z0-9]{4}$/);
});

test('only ignored files that .worktreeinclude names are copied, and never through a link that leaves the project', async () => {
  const outside = newFolder('outside');
  put(outside, 'secret.env', 'outside\n');
  const folder = newRepository({ '.gitignore': '*.env\nnode_modules/\nlinked/\nlocal/\n', '.worktreeinclude': '*.env\n!no.env\nlinked/\nplain.txt\nlocal/\n', 'a.txt': 'one\n' });
  put(folder, '.env', 'mine\n');
  chmodSync(path.join(folder, '.env'), 0o600);
  put(folder, 'né/é è\nc.env', 'odd\n');
  put(folder, 'no.env', 'no\n');
  put(folder, 'plain.txt', 'not ignored\n');
  put(folder, 'node_modules/x/index.js', 'x');
  put(folder, 'local/keep', 'kept\n');
  symlinkSync(path.join(outside, 'secret.env'), path.join(folder, 'away.env'));
  symlinkSync('.env', path.join(folder, 'inside.env'));
  symlinkSync(outside, path.join(folder, 'linked'));
  const made = await make(folder);
  assert.deepEqual(made.copied.sort(), ['.env', 'inside.env', 'local/keep', 'né/é è\nc.env'].sort());
  assert.deepEqual(made.notCopied, ['away.env']);
  assert.equal(read(made.folder, '.env'), 'mine\n');
  assert.equal(statSync(path.join(made.folder, '.env')).mode & 0o777, 0o600);
  assert.equal(sh(made.folder, 'status', '--porcelain', '-uall'), '', 'nothing copied could be committed');
  for (const name of ['no.env', 'plain.txt', 'node_modules', 'away.env', 'linked']) assert.equal(existsSync(path.join(made.folder, name)), false, name);
});

test('a file the commit does not ignore, or that would land outside through a link in it, is not copied', async () => {
  const outside = newFolder('outside');
  const folder = newRepository({ 'a.txt': 'one\n' });
  symlinkSync(outside, path.join(folder, 'config'));
  const base = commit(folder, 'config is a link');
  rmSync(path.join(folder, 'config'));
  commit(folder, 'now it is a folder', { '.gitignore': '*.env\nconfig/local\n', '.worktreeinclude': '*.env\nconfig/\n' });
  put(folder, 'my.env', 'secret\n');
  put(folder, 'config/local', 'secret\n');
  const made = await make(folder, { base });
  assert.deepEqual([made.copied, made.notCopied.sort()], [[], ['config/local', 'my.env']]);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(sh(made.folder, 'status', '--porcelain'), '');
});

test('without a commit, or from one that is gone, it says so and leaves nothing', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  assert.deepEqual(await stuck(make(folder)), { kind: 'gone', what: 'commit', name: folder });
  assert.equal((await stuck(make(newRepository(), { base: '--force' }))).kind, 'gone');
  assert.deepEqual(await stuck(make(newFolder('no repository'))).then((why) => why.kind), 'gone');
});

test('a hook after the checkout may fail, a filter may not: then nothing is left behind', async () => {
  const folder = newRepository({ 'a.txt': 'one\n' });
  hook(folder, 'post-checkout', 'exit 3');
  assert.equal(sh((await make(folder)).folder, 'status', '--porcelain'), '');
  const other = newRepository({ '.gitattributes': '*.bin filter=away\n' });
  configure('[filter "away"]\n\tclean = cat\n\tsmudge = no-such-filter\n\trequired = true\n');
  commit(other, 'needs it', { 'x.bin': 'x' });
  await assert.rejects(make(other), /no-such-filter/);
  assert.equal(sh(other, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal((await worktrees(other)).length, 1);
});

test('the list has odd folder names, branches, and who is locked', async () => {
  const folder = newRepository();
  const odd = path.join(newFolder(), 'a \n"b" é');
  sh(folder, 'worktree', 'add', '-q', '--lock', '-b', 'x/y', odd);
  sh(folder, 'checkout', '-q', '--detach');
  const head = sh(folder, 'rev-parse', 'HEAD');
  assert.deepEqual(await worktrees(odd), [{ folder, head, branch: null, locked: false }, { folder: odd, head, branch: 'x/y', locked: true }]);
});

test('a worktree opened by hand begins at the branch it was given, and its folder may go alone', async () => {
  const folder = newRepository();
  sh(folder, 'checkout', '-qb', 'old');
  const old = commit(folder, 'old', { 'a.txt': 'old\n' });
  sh(folder, 'checkout', '-q', 'main');
  const open = (branch: string, from?: string) => openWorktree({ project: folder, home: path.join(temporary, 'home'), branch, from });
  const { folder: place } = await open('from-old', 'refs/heads/old');
  assert.equal(sh(place, 'rev-parse', 'HEAD'), old);
  await assert.rejects(open('from-none', 'main~1'), { code: 'not-understood' });
  assert.deepEqual(await stuck(open('from-none', 'refs/heads/none')), { kind: 'gone', what: 'branch', name: 'refs/heads/none' });

  const mine = commit(place, 'mine', { 'a.txt': 'mine\n' });
  const asked = { branch: 'from-old', into: ['refs/heads/main'], keepsBranch: true };
  const first = await removeWorktree(place, asked);
  assert.ok(!first.gone);
  assert.deepEqual(await removeWorktree(place, { ...asked, agreed: first.loss.token }), { gone: true, branch: null });
  assert.equal(existsSync(place), false);
  assert.equal(sh(folder, 'rev-parse', 'from-old'), mine);
});

test('a landed and clean worktree goes with its branch; what links lead to stays', async () => {
  const folder = newRepository({ '.gitignore': 'node_modules\n' });
  const outside = newFolder('outside');
  put(outside, 'x', 'x');
  const { folder: goal, branch } = await make(folder);
  put(goal, 'node_modules/a/b', 'x');
  symlinkSync(outside, path.join(goal, 'node_modules/link'));
  const tip = commit(goal, 'goal', { 'a.txt': 'two\n' });
  const asked = { branch, into: ['refs/heads/main'] };
  const before = await removeWorktree(goal, asked);
  assert.ok(!before.gone && before.loss.commits.length === 1, 'its commit is nowhere else');
  sh(folder, 'merge', '-q', branch);
  assert.deepEqual(await removeWorktree(goal, asked), { gone: true, branch: { name: branch, was: tip } });
  assert.equal(existsSync(goal), false);
  assert.equal(read(outside, 'x'), 'x');
  assert.equal(sh(folder, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal((await worktrees(folder)).length, 1);
  assert.deepEqual(await removeWorktree(goal, { ...asked, repository: path.join(folder, '.git') }), { gone: true, branch: null }, 'a second time finds nothing to do');
});

test('what would be lost is shown, and goes only by the word given for just that', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', '.gitignore': '*.env\nnode_modules\n', '.worktreeinclude': '*.env\n' });
  put(folder, 'same.env', 'mine\n');
  put(folder, 'other.env', 'mine\n');
  const { folder: goal, branch } = await make(folder);
  assert.deepEqual((await wouldLose(goal, branch)).files, []);
  commit(goal, 'only here: é');
  put(goal, 'a.txt', 'open\n');
  put(goal, 'new\nfile.txt', 'x');
  put(goal, 'other.env', 'changed here\n');
  put(goal, 'node_modules/x', 'not worth a word');
  sh(goal, 'submodule', 'add', '-q', newRepository(), 'part');
  const loss = await wouldLose(goal, branch);
  assert.deepEqual(loss.files.sort(), ['.gitmodules', 'a.txt', 'new\nfile.txt', 'other.env', 'part'].sort());
  assert.deepEqual(loss.commits.map((one) => one.title), ['only here: é']);
  assert.deepEqual(loss.repositories, ['part']);

  const asked = { branch, into: ['refs/heads/main'] };
  put(goal, 'a.txt', 'changed after it was shown\n');
  const late = await removeWorktree(goal, { ...asked, agreed: loss.token });
  assert.ok(!late.gone && late.loss.token !== loss.token);
  assert.equal(read(goal, 'a.txt'), 'changed after it was shown\n');
  const tip = sh(goal, 'rev-parse', 'HEAD');
  assert.deepEqual(await removeWorktree(goal, { ...asked, agreed: late.loss.token }), { gone: true, branch: { name: branch, was: tip } });
});

test('commits on no branch, a merge going on, a process inside, a lock: it stays', async () => {
  const folder = newRepository();
  const asked = { into: ['refs/heads/main'] };
  const { folder: goal, branch } = await make(folder);
  const stays = async () => {
    const answer = await removeWorktree(goal, { ...asked, branch });
    assert.ok(!answer.gone && existsSync(goal));
    return answer.loss;
  };
  sh(goal, 'checkout', '-q', '--detach');
  commit(goal, 'on no branch', { 'b.txt': 'x' });
  assert.deepEqual((await stays()).commits.map((one) => one.title), ['on no branch']);
  sh(goal, 'checkout', '-q', branch);

  mkdirSync(path.join(goal, 'café'));
  const inside = spawn('/bin/sh', ['-c', 'echo in; exec sleep 600'], { cwd: path.join(goal, 'café'), stdio: ['ignore', 'pipe', 'ignore'] });
  await once(inside.stdout, 'data');
  assert.deepEqual((await stays()).running.map((one) => one.pid), [inside.pid]);
  inside.kill();
  await once(inside, 'exit');

  sh(folder, 'worktree', 'lock', goal);
  const locked = await stays();
  assert.equal(locked.locked, true);
  assert.equal((await removeWorktree(goal, { ...asked, branch, agreed: locked.token })).gone, false, 'the person\'s lock is stronger than a word');
  sh(folder, 'worktree', 'unlock', goal);
  assert.equal((await removeWorktree(goal, { ...asked, branch })).gone, true);
});

test('a Git of ours that reads in it for a page does not keep it', async () => {
  const folder = newRepository();
  const { folder: goal, branch } = await make(folder);
  const looking = spawn('git', ['cat-file', '--batch-check'], { cwd: goal, stdio: ['pipe', 'pipe', 'ignore'] });
  looking.stdin.write('HEAD\n');
  await once(looking.stdout, 'data');
  assert.deepEqual((await wouldLose(goal, branch)).running, []);
  looking.stdin.end();
  await once(looking, 'exit');
});

test('the main checkout is never removed', async () => {
  const folder = newRepository();
  await assert.rejects(removeWorktree(folder, { branch: 'main', into: ['refs/heads/main'], agreed: 'x' }), /main checkout/);
  assert.ok(existsSync(path.join(folder, 'a.txt')));
});

test('a file written while it goes brings it back', async () => {
  const folder = newRepository();
  const { folder: goal, branch } = await make(folder);
  const restore = replaceGit(`case "$PWD $*" in *.going*" status "*) echo late > late.txt;; esac; exec "$GIT" "$@"`);
  try {
    const answer = await removeWorktree(goal, { branch, into: ['refs/heads/main'] });
    assert.ok(!answer.gone);
    assert.deepEqual(answer.loss.files, ['late.txt']);
  } finally {
    restore();
  }
  assert.equal(read(goal, 'late.txt'), 'late\n');
  assert.equal(sh(goal, 'status', '--porcelain'), '?? late.txt');
  assert.equal((await worktrees(folder))[1]!.folder, goal);
});

test('cut off while it goes, it goes on; an old worktree is found under both names', async () => {
  const folder = newRepository();
  const repository = path.join(folder, '.git');
  for (const cut of ['renamed', 'half deleted', 'deleted']) {
    const { folder: goal, branch } = await make(folder);
    const own = sh(goal, 'rev-parse', '--absolute-git-dir');
    renameSync(goal, `${goal}.going`);
    if (cut === 'renamed') {
      // Git writes a new address for a worktree it has not seen for a day.
      utimesSync(path.join(own, 'gitdir'), 0, 0);
      sh(`${goal}.going`, 'status');
    } else {
      rmSync(path.join(`${goal}.going`, '.git'));
      if (cut === 'deleted') rmSync(`${goal}.going`, { recursive: true });
    }
    assert.equal((await removeWorktree(goal, { repository, branch, into: ['refs/heads/main'] })).gone, true, cut);
    assert.equal(existsSync(`${goal}.going`), false, cut);
    assert.equal((await worktrees(folder)).length, 1, cut);
    assert.equal(sh(folder, 'branch', '--format=%(refname:short)'), 'main', cut);
  }
});

test('worktrees of the person whose folder is away for now stay known to Git', async () => {
  const folder = newRepository();
  const away = path.join(newFolder(), 'drive');
  sh(folder, 'worktree', 'add', '-q', '-b', 'mine', away);
  renameSync(away, `${away}-unplugged`);
  const { folder: goal, branch } = await make(folder);
  assert.equal((await removeWorktree(goal, { branch, into: ['refs/heads/main'] })).gone, true);
  assert.deepEqual((await worktrees(folder)).map((one) => one.branch), ['main', 'mine']);
});
