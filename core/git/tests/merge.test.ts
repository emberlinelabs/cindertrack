import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { commitOf } from '../look.ts';
import { bringUp, mergeIn } from '../merge.ts';
import { Stop, type Stuck } from '../stuck.ts';
import { commit, configure, hook, newFolder, newRepository, put, read, replaceGit, sh, temporary } from './repositories.ts';

const nothing = async () => {};
const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall');
async function stuck(work: Promise<unknown>): Promise<Stuck> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Stop, String(error));
    return error.stuck;
  }
  assert.fail('it was not stuck');
}

/** The person's checkout on main; a worktree of a goal with one commit more, `files`. */
function newGoal(first: Record<string, string>, files: Record<string, string>): { folder: string; goal: string; tip: string; base: string } {
  const folder = newRepository(first);
  const base = sh(folder, 'rev-parse', 'HEAD');
  const goal = path.join(newFolder(), 'goal');
  sh(folder, 'worktree', 'add', '-q', '-b', 'goal/x', goal);
  return { folder, goal, base, tip: commit(goal, 'goal', files) };
}

test('bringing a branch up moves the folder it is checked out in; other work there stays, staged or not', async () => {
  const { folder, tip } = newGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n', 'c.txt': 'one\n' }, { 'a.txt': 'two\n', 'new/café.txt': 'new\n' });
  // With this, Git would put the person's work away and back, and what was staged comes back unstaged.
  sh(folder, 'config', 'merge.autostash', 'true');
  put(folder, 'b.txt', 'mine\n');
  put(folder, 'c.txt', 'mine\n');
  sh(folder, 'add', 'c.txt');
  put(folder, 'mine.txt', 'mine\n');
  assert.deepEqual(await bringUp(folder, 'main', tip, nothing, false), { state: 'up', folder });
  assert.equal(sh(folder, 'rev-parse', 'main'), tip);
  assert.equal(read(folder, 'new/café.txt'), 'new\n');
  assert.equal(status(folder), ' M b.txt\nM  c.txt\n?? mine.txt');
  assert.deepEqual(await bringUp(folder, 'main', tip, nothing, false), { state: 'up', folder }, 'a second time changes nothing');
});

test('a branch nobody has checked out moves alone; one that is absent is not made', async () => {
  const { folder, tip } = newGoal({ 'a.txt': 'one\n' }, { 'a.txt': 'two\n' });
  sh(folder, 'checkout', '-q', '-b', 'mine');
  assert.deepEqual(await bringUp(folder, 'main', tip, nothing, false), { state: 'up', folder: null });
  assert.equal(sh(folder, 'rev-parse', 'main'), tip);
  assert.equal(read(folder, 'a.txt'), 'one\n');
  assert.deepEqual(await bringUp(folder, 'nowhere', tip, nothing, false), { state: 'none' });
});

test('a file of the person in the way: the folder is left as it is, and the file is named', async () => {
  const cases: [string, (folder: string) => void, string, string[]][] = [
    ['changed', (folder) => put(folder, 'a.txt', 'mine\n'), 'open', ['a.txt']],
    ['staged', (folder) => (put(folder, 'a.txt', 'mine\n'), sh(folder, 'add', 'a.txt')), 'open', ['a.txt']],
    ['deleted', (folder) => rmSync(path.join(folder, 'a.txt')), 'open', ['a.txt']],
    ['untracked', (folder) => put(folder, 'new.txt', 'mine\n'), 'untracked', ['new.txt']],
    // Git by itself writes over ignored files without a word.
    ['ignored', (folder) => put(folder, 'my.secret', 'mine\n'), 'untracked', ['my.secret']],
    ['a file where a folder comes', (folder) => put(folder, 'deep', 'mine\n'), 'untracked', ['deep']],
    ['a folder where a file comes', (folder) => put(folder, 'flat/my.secret', 'mine\n'), 'untracked', ['flat/my.secret']],
    ['a link', (folder) => symlinkSync('nowhere', path.join(folder, 'new.txt')), 'untracked', ['new.txt']],
  ];
  for (const [name, change, why, files] of cases) {
    const { folder, goal, base } = newGoal({ 'a.txt': 'one\n', '.gitignore': '*.secret\n' }, { 'a.txt': 'two\n', 'new.txt': 'goal\n', 'deep/x.txt': 'goal\n', flat: 'goal\n' });
    put(goal, 'my.secret', 'goal\n');
    sh(goal, 'add', '-f', 'my.secret');
    sh(goal, 'commit', '-q', '--amend', '--no-edit');
    change(folder);
    const before = [status(folder), ...readdirSync(folder)];
    const here = await bringUp(folder, 'main', sh(goal, 'rev-parse', 'HEAD'), nothing, false);
    assert.deepEqual(here, { state: 'left', folder, why, files, said: '' }, name);
    assert.deepEqual([status(folder), ...readdirSync(folder)], before, name);
    assert.equal(sh(folder, 'rev-parse', 'main'), base, name);
    if (existsSync(path.join(folder, 'my.secret'))) assert.equal(read(folder, 'my.secret'), 'mine\n');
  }
});

test('a change hidden from Git\'s status is still not written over', async () => {
  for (const flag of ['--assume-unchanged', '--skip-worktree']) {
    const { folder, tip, base } = newGoal({ 'a.txt': 'one\n' }, { 'a.txt': 'two\n' });
    sh(folder, 'update-index', flag, 'a.txt');
    put(folder, 'a.txt', 'mine\n');
    const here = await bringUp(folder, 'main', tip, nothing, false);
    assert.ok(here.state === 'left' && here.why === 'git' && /a\.txt/.test(here.said), JSON.stringify(here));
    assert.equal(read(folder, 'a.txt'), 'mine\n');
    assert.equal(sh(folder, 'rev-parse', 'main'), base);
  }
});

test('a branch that went another way, is in a rebase, in a merge, or whose folder is gone stays', async () => {
  const { folder, tip } = newGoal({ 'a.txt': 'one\n' }, { 'a.txt': 'two\n' });
  const why = async () => {
    const at = sh(folder, 'rev-parse', 'main');
    const here = await bringUp(folder, 'main', tip, nothing, false);
    assert.equal(sh(folder, 'rev-parse', 'main'), at);
    return here.state === 'left' ? here.why : here.state;
  };
  sh(folder, 'checkout', '-q', '-b', 'side');
  commit(folder, 'side', { 'b.txt': 'side\n' });
  sh(folder, 'checkout', '-q', 'main');
  sh(folder, 'merge', '-q', '--no-commit', '--no-ff', 'side');
  assert.equal(await why(), 'busy');
  sh(folder, 'merge', '--abort');
  assert.throws(() => sh(folder, 'rebase', '-q', '--force-rebase', '-x', 'false', '--root'));
  assert.equal(await why(), 'busy');
  sh(folder, 'rebase', '--abort');
  const away = path.join(newFolder(), 'away');
  sh(folder, 'checkout', '-q', 'side');
  sh(folder, 'worktree', 'add', '-q', away, 'main');
  rmSync(away, { recursive: true });
  assert.equal(await why(), 'gone');
  sh(folder, 'worktree', 'prune');
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'elsewhere', { 'b.txt': 'b\n' });
  assert.equal(await why(), 'moved');
});

test('a filter that fails is found before the folder is touched', async () => {
  const flag = path.join(temporary, 'broken');
  const filter = path.join(temporary, 'smudge');
  writeFileSync(filter, `#!/bin/sh\n[ ! -e '${flag}' ] || { echo "no filter for $1" >&2; exit 1; }\nexec cat\n`, { mode: 0o755 });
  configure(`[filter "broken"]\n\tclean = cat\n\tsmudge = '${filter}' %f\n\trequired = true\n`);
  const { folder, tip } = newGoal({ '.gitattributes': 'm.txt filter=broken\n', 'a.txt': 'one\n', 'm.txt': 'one\n' }, { 'a.txt': 'two\n', 'm.txt': 'two\n' });
  const other = path.join(newFolder(), 'other');
  sh(folder, 'worktree', 'add', '-q', '-b', 'goal/y', other);
  writeFileSync(flag, '');
  const here = await bringUp(folder, 'main', tip, nothing, false);
  assert.ok(here.state === 'left' && here.why === 'git' && /no filter for m\.txt/.test(here.said), JSON.stringify(here));
  assert.equal(status(folder), '');
  await assert.rejects(mergeIn(other, 'goal/y', tip, 'x', nothing, false), /no filter for m\.txt/);
  assert.equal(status(other), '');
  rmSync(flag);
});

test('Git dies with half of the files written: they are taken back, and what is not Git\'s is named', async () => {
  const first = { 'a.txt': 'one\n', 'gone.txt': 'one\n', 'z.txt': 'one\n' };
  const half = (folder: string) => {
    put(folder, 'a.txt', 'two\n');
    put(folder, 'new/n.txt', 'new\n');
    rmSync(path.join(folder, 'gone.txt'));
  };
  const make = () => {
    const made = newGoal(first, { 'a.txt': 'two\n', 'z.txt': 'two\n', 'new/n.txt': 'new\n' });
    rmSync(path.join(made.goal, 'gone.txt'));
    return { ...made, tip: commit(made.goal, 'less') };
  };
  const { folder, tip, base } = make();
  // This git writes a part, says something and ends.
  const restore = replaceGit(`case "$*" in *--ff-only*) printf 'two\\n' > a.txt; mkdir -p new; printf 'new\\n' > new/n.txt; rm gone.txt; echo "disk full" >&2; exit 128;; esac; exec "$GIT" "$@"`);
  try {
    assert.deepEqual(await bringUp(folder, 'main', tip, nothing, false), { state: 'left', folder, why: 'git', files: [], said: 'disk full' });
  } finally {
    restore();
  }
  assert.equal(status(folder), '');
  assert.equal(sh(folder, 'rev-parse', 'main'), base);

  // The whole machine stopped: found at the next start, and carried on.
  half(folder);
  assert.deepEqual(await bringUp(folder, 'main', tip, nothing, true), { state: 'up', folder });
  assert.equal(status(folder), '');
  assert.equal(sh(folder, 'rev-parse', 'main'), tip);

  // The same, and the person wrote in one of the files since.
  const other = make();
  half(other.folder);
  put(other.folder, 'z.txt', 'mine\n');
  const here = await bringUp(other.folder, 'main', other.tip, nothing, true);
  assert.deepEqual(here, { state: 'left', folder: other.folder, why: 'open', files: ['z.txt'], said: '' });
  assert.equal(status(other.folder), ' M z.txt');

  // Git was killed too and left its lock: the files are mended, the lock is named and not ours to remove.
  const locked = make();
  half(locked.folder);
  const lock = path.join(locked.folder, '.git/index.lock');
  writeFileSync(lock, '');
  const waits = await bringUp(locked.folder, 'main', locked.tip, nothing, true);
  assert.ok(waits.state === 'left' && waits.why === 'git' && waits.said.includes(lock), JSON.stringify(waits));
  assert.deepEqual([status(locked.folder), existsSync(lock)], ['', true]);

  // Not begun by us: files that look like the goal's are the person's own.
  const own = make();
  half(own.folder);
  const kept = await bringUp(own.folder, 'main', own.tip, nothing, false);
  assert.ok(kept.state === 'left' && kept.why === 'open');
  assert.equal(read(own.folder, 'a.txt'), 'two\n');
});

test('merging into the goal\'s branch: a clean one is one commit, a conflict touches nothing and names the files', async () => {
  const { folder, goal, tip } = newGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n' }, { 'a.txt': 'goal\n' });
  const moved = commit(folder, 'moved', { 'b.txt': 'main\n', 'é\n.txt': 'main\n' });
  let touched = 0;
  await mergeIn(goal, 'goal/x', moved, 'main', async () => void touched++, false);
  assert.equal(sh(goal, 'log', '-1', '--format=%P'), `${tip} ${moved}`);
  assert.equal(sh(goal, 'log', '-1', '--format=%s'), "Merge branch 'main' into goal/x");
  assert.equal(status(goal), '');
  await mergeIn(goal, 'goal/x', moved, 'main', async () => void touched++, false);
  assert.equal(touched, 1, 'a second time does nothing');

  const at = sh(goal, 'rev-parse', 'HEAD');
  const against = commit(folder, 'against', { 'a.txt': 'main\n', 'é\n.txt': 'later\n' });
  commit(goal, 'later', { 'é\n.txt': 'goal\n' });
  const now = sh(goal, 'rev-parse', 'HEAD');
  assert.notEqual(now, at);
  assert.deepEqual(await stuck(mergeIn(goal, 'goal/x', against, 'main', async () => void touched++, false)), { kind: 'conflict', files: ['a.txt', 'é\n.txt'], with: 'main' });
  assert.equal(touched, 1);
  assert.deepEqual([sh(goal, 'rev-parse', 'HEAD'), status(goal), sh(folder, 'rev-parse', 'main')], [now, '', against]);
});

test('the person\'s settings do not turn a merge into something else', async () => {
  const { folder, goal, tip } = newGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n' }, { 'a.txt': 'goal\n' });
  sh(folder, 'config', 'merge.ff', 'only');
  sh(folder, 'config', 'merge.autostash', 'true');
  sh(folder, 'config', 'branch.goal/x.mergeOptions', '--no-commit --squash');
  const moved = commit(folder, 'moved', { 'b.txt': 'main\n' });
  await mergeIn(goal, 'goal/x', moved, 'main', nothing, false);
  assert.equal(sh(goal, 'log', '-1', '--format=%P'), `${tip} ${moved}`);
});

test('a merge is not begun over open changes or files Git does not know', async () => {
  const { folder, goal } = newGoal({ 'a.txt': 'one\n', '.gitignore': '*.secret\n' }, { 'a.txt': 'goal\n' });
  put(folder, 'my.secret', 'main\n');
  sh(folder, 'add', '-f', 'my.secret');
  const moved = commit(folder, 'moved');
  put(goal, 'my.secret', 'mine\n');
  assert.deepEqual(await stuck(mergeIn(goal, 'goal/x', moved, 'main', nothing, false)), { kind: 'dirty', why: 'untracked', files: ['my.secret'], folder: goal });
  assert.equal(read(goal, 'my.secret'), 'mine\n');
  rmSync(path.join(goal, 'my.secret'));
  put(goal, 'a.txt', 'open\n');
  assert.deepEqual(await stuck(mergeIn(goal, 'goal/x', moved, 'main', nothing, false)), { kind: 'dirty', why: 'open', files: ['a.txt'], folder: goal });
});

test('a hook that forbids the merge: its words, and the branch as before', async () => {
  const { folder, goal, tip } = newGoal({ 'a.txt': 'one\n' }, { 'a.txt': 'goal\n' });
  const moved = commit(folder, 'moved', { 'b.txt': 'main\n' });
  hook(folder, 'commit-msg', 'echo "no such words" >&2; exit 1');
  const said = await stuck(mergeIn(goal, 'goal/x', moved, 'main', nothing, false));
  assert.ok(said.kind === 'hook' && said.hook === 'merge' && /no such words/.test(said.said), JSON.stringify(said));
  assert.deepEqual([sh(goal, 'rev-parse', 'HEAD'), status(goal)], [tip, '']);
});

test('a merge cut off in the middle is begun again; one in which somebody works is not', async () => {
  const { folder, goal, tip } = newGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n' }, { 'a.txt': 'goal\n' });
  const moved = commit(folder, 'moved', { 'b.txt': 'main\n', 'c.txt': 'main\n' });
  put(goal, 'b.txt', 'main\n');
  await mergeIn(goal, 'goal/x', moved, 'main', nothing, true);
  assert.equal(sh(goal, 'log', '-1', '--format=%P'), `${tip} ${moved}`);
  assert.equal(status(goal), '');

  sh(goal, 'reset', '-q', '--hard', tip);
  sh(goal, 'merge', '-q', '--no-commit', moved);
  await mergeIn(goal, 'goal/x', moved, 'main', nothing, true);
  assert.equal(sh(goal, 'log', '-1', '--format=%P'), `${tip} ${moved}`);

  sh(goal, 'reset', '-q', '--hard', tip);
  sh(goal, 'merge', '-q', '--no-commit', moved);
  put(goal, 'b.txt', 'somebody\n');
  assert.deepEqual(await stuck(mergeIn(goal, 'goal/x', moved, 'main', nothing, true)), { kind: 'dirty', why: 'busy', files: ['merge'], folder: goal });
  assert.equal(read(goal, 'b.txt'), 'somebody\n');
});

test('links and changed modes are brought up too, and taken back', async () => {
  const { folder, goal } = newGoal({ 'a.txt': 'one\n' }, {});
  symlinkSync('a.txt', path.join(goal, 'link'));
  const tip = commit(goal, 'link');
  symlinkSync('a.txt', path.join(folder, 'link'));
  assert.deepEqual(await bringUp(folder, 'main', tip, nothing, true), { state: 'up', folder });
  assert.ok(lstatSync(path.join(folder, 'link')).isSymbolicLink());
  assert.equal(await commitOf(folder, 'main'), tip);
});

test('Git killed in the middle of a merge: the folder is as before, and it is said', async () => {
  const { folder, goal, tip } = newGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n' }, { 'a.txt': 'goal\n' });
  const moved = commit(folder, 'moved', { 'b.txt': 'main\n', 'c.txt': 'main\n' });
  const restore = replaceGit(`case "$*" in *" merge -q"*) printf 'main\\n' > c.txt; rm b.txt; kill -9 $$;; esac; exec "$GIT" "$@"`);
  try {
    await assert.rejects(mergeIn(goal, 'goal/x', moved, 'main', nothing, false), /git merge/);
  } finally {
    restore();
  }
  assert.deepEqual([sh(goal, 'rev-parse', 'HEAD'), status(goal)], [tip, '']);
});
