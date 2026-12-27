import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bringBack } from '../discard.ts';
import { type Known, type Plan, stepsOf } from '../steps.ts';
import { forget, keep as keepInTime, turnOver, undo, whatComesBack, whatUndoDoes } from '../undo.ts';
import { commit, configure, hook, newFolder, newProject, newRepository, put, read, replaceGit, sh } from './repositories.ts';

const rows = (plan: Plan) => (plan.state === 'list' ? plan.rows.map((row) => [row.path, row.does, row.ask]) : plan);
const token = (plan: Plan) => (plan.state === 'list' ? plan.token : assert.fail(JSON.stringify(plan)));
const refs = (folder: string) => sh(folder, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags', 'refs/stash');
const theirs = (folder: string) => [refs(folder), sh(folder, 'rev-parse', 'HEAD'), sh(folder, 'ls-files', '-s'), sh(folder, 'diff', '--cached')];

/** A busy machine must not decide a test. */
const keep = (folder: string, chatId: string, turnId: string, options: { budget?: number; now?: () => number } = {}) => keepInTime(folder, chatId, turnId, { budget: 600_000, ...options });

async function turn(folder: string, id: string, work: () => void): Promise<string[]> {
  assert.equal((await keep(folder, 'chat', id)).kept, true);
  work();
  return (await turnOver(folder, 'chat', id))!.map((file) => file.path);
}

test('files go back to before the turn, staged work, stash and commits stay, and the undoing is undone', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'gone.txt': 'gone\n', 'staged.txt': 'one\n', 'old name.txt': 'long enough\n', '.gitignore': 'secret\n', 'hidden.txt': 'one\n' });
  put(folder, 'a.txt', 'stashed\n');
  sh(folder, 'stash', '-q');
  put(folder, 'staged.txt', 'staged\n');
  put(folder, 'new and staged.txt', 'staged\n');
  sh(folder, 'add', '-A');
  put(folder, 'staged.txt', 'further\n');
  put(folder, 'mine.txt', 'mine\n');
  put(folder, 'secret', 'secret\n');
  sh(folder, 'update-index', '--assume-unchanged', 'hidden.txt');
  hook(folder, 'post-index-change', `touch ${path.join(folder, '../ran')}`);
  hook(folder, 'reference-transaction', `touch ${path.join(folder, '../ran')}`);
  const index = readFileSync(path.join(folder, '.git/index'));
  const changed = await turn(folder, 't1', () => {
    put(folder, 'a.txt', 'two\n');
    rmSync(path.join(folder, 'gone.txt'));
    put(folder, 'deep/er/new.txt', 'new\n');
    put(folder, 'staged.txt', 'by the agent\n');
    put(folder, 'hidden.txt', 'by the agent\n');
    renameSync(path.join(folder, 'old name.txt'), path.join(folder, 'very café.txt'));
    put(folder, 'secret', 'other\n');
  });
  assert.deepEqual(changed, ['a.txt', 'deep/er/new.txt', 'gone.txt', 'hidden.txt', 'staged.txt', 'very café.txt']);
  assert.deepEqual(readFileSync(path.join(folder, '.git/index')), index);
  assert.equal(existsSync(path.join(folder, '../ran')), false, 'no hook ran');

  const before = theirs(folder);
  const plan = await whatUndoDoes(folder, 'chat', 't1');
  assert.deepEqual(rows(plan), [
    ['a.txt', 'write', null], ['deep/er/new.txt', 'delete', null], ['gone.txt', 'make', null], ['hidden.txt', 'write', null],
    ['old name.txt', 'make', null], ['staged.txt', 'write', null], ['very café.txt', 'delete', null],
  ]);
  const done = await undo(folder, 'chat', 't1', { token: token(plan) });
  assert.equal(done.state, 'done');
  assert.deepEqual(['a.txt', 'gone.txt', 'staged.txt', 'hidden.txt', 'old name.txt', 'mine.txt', 'secret'].map((file) => read(folder, file)), ['one\n', 'gone\n', 'further\n', 'one\n', 'long enough\n', 'mine\n', 'other\n']);
  assert.equal(existsSync(path.join(folder, 'deep')), false);
  assert.deepEqual(theirs(folder), before);
  assert.deepEqual(await whatUndoDoes(folder, 'chat', 't1'), { state: 'nothing', left: [] });

  const back = await whatComesBack(folder, done.state === 'done' ? done.step : '');
  assert.equal((await bringBack(folder, done.state === 'done' ? done.step : '', { token: token(back) })).state, 'done');
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'deep/er/new.txt'), existsSync(path.join(folder, 'gone.txt'))], ['two\n', 'new\n', false]);
  assert.deepEqual(theirs(folder), before);
});

test('what somebody else changed is asked about, and a later turn goes back with an earlier one', async () => {
  const folder = newRepository({ 'a.txt': '0\n', 'b.txt': '0\n', 'c.txt': '0\n', 'd.txt': '0\n' });
  await turn(folder, 't1', () => ['a.txt', 'b.txt', 'c.txt', 'd.txt'].forEach((file) => put(folder, file, '1\n')));
  put(folder, 'b.txt', 'by hand between\n');
  await turn(folder, 't2', () => ['a.txt', 'b.txt'].forEach((file) => put(folder, file, '2\n')));
  put(folder, 'c.txt', 'by hand after\n');
  const known: Known = { own: [], others: ['d.txt'] };
  const plan = await whatUndoDoes(folder, 'chat', 't1', known);
  assert.deepEqual(rows(plan), [['a.txt', 'write', null], ['b.txt', 'write', 'between'], ['c.txt', 'write', 'since'], ['d.txt', 'write', 'others']]);
  assert.deepEqual(rows(await whatUndoDoes(folder, 'chat', 't2')), [['a.txt', 'write', null], ['b.txt', 'write', null]]);

  put(folder, 'd.txt', 'since the list\n');
  const late = await undo(folder, 'chat', 't1', { token: token(plan) }, known);
  assert.equal(late.state, 'changed');
  assert.equal(read(folder, 'a.txt'), '2\n');
  const done = await undo(folder, 'chat', 't1', { token: token(late.state === 'changed' ? late.plan : plan), also: ['c.txt'] }, known);
  assert.deepEqual(done.state === 'done' && done.files, ['a.txt', 'c.txt']);
  assert.deepEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((file) => read(folder, file)), ['0\n', '2\n', '0\n', 'since the list\n']);

  // The chat goes on after its files were put back: that is no work of a stranger.
  await turn(folder, 't3', () => put(folder, 'a.txt', '3\n'));
  const again = await whatUndoDoes(folder, 'chat', 't1', known);
  assert.deepEqual(rows(again).valueOf() && (rows(again) as unknown[][]).find(([file]) => file === 'a.txt'), ['a.txt', 'write', null]);
});

test('two undoings at once: one is done, the other finds nothing to do', async () => {
  const folder = newRepository();
  await turn(folder, 't1', () => put(folder, 'a.txt', 'two\n'));
  const agreed = { token: token(await whatUndoDoes(folder, 'chat', 't1')) };
  const both = await Promise.all([undo(folder, 'chat', 't1', agreed), undo(folder, 'chat', 't1', agreed)]);
  assert.deepEqual(both.map((one) => (one.state === 'changed' ? one.plan.state : one.state)).sort(), ['done', 'nothing']);
  assert.equal(read(folder, 'a.txt'), 'one\n');
});

test('an agent that commits and merges in its turn: its own work goes back, what the merge brought stays, commits stay', async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'c.txt': 'one\n' });
  sh(folder, 'checkout', '-qb', 'far');
  commit(folder, 'far', { 'brought.txt': 'far\n', 'c.txt': 'far\n' });
  sh(folder, 'push', '-q', 'origin', 'far');
  sh(folder, 'checkout', '-q', 'main');
  const changed = await turn(folder, 't1', () => {
    commit(folder, 'work', { 'a.txt': 'two\n', 'c.txt': 'near\n' });
    assert.throws(() => sh(folder, 'merge', '-q', 'far'));
    commit(folder, 'merged', { 'c.txt': 'both\n' });
    commit(folder, 'more', { 'b.txt': 'new\n' });
  });
  assert.deepEqual(changed, ['a.txt', 'b.txt', 'c.txt']);
  const head = sh(folder, 'rev-parse', 'HEAD');
  const plan = await whatUndoDoes(folder, 'chat', 't1');
  assert.deepEqual(rows(plan), [['a.txt', 'write', null], ['b.txt', 'delete', null], ['c.txt', 'write', null]]);
  await undo(folder, 'chat', 't1', { token: token(plan) });
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'c.txt'), read(folder, 'brought.txt'), sh(folder, 'rev-parse', 'HEAD')], ['one\n', 'one\n', 'far\n', head]);
  assert.equal(sh(server, 'for-each-ref', 'refs/cindertrack'), '');
});

test('a turn that was cut off asks about files the agent did not name', async () => {
  const folder = newRepository();
  await keep(folder, 'chat', 't1');
  put(folder, 'a.txt', 'agent\n');
  put(folder, 'other.txt', 'who?\n');
  const known = { own: ['a.txt'], others: [] };
  assert.deepEqual(rows(await whatUndoDoes(folder, 'chat', 't1', known)), [['a.txt', 'write', null], ['other.txt', 'delete', 'unsure']]);
  await turn(folder, 't2', () => put(folder, 'a.txt', 'agent again\n'));
  assert.deepEqual(rows(await whatUndoDoes(folder, 'chat', 't1', known)), [['a.txt', 'write', null], ['other.txt', 'delete', 'unsure']]);
});

test('before the first commit, only the project\'s folder, and a large file left out by name', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'web/a.txt', 'one\n');
  put(folder, 'core/a.txt', 'one\n');
  writeFileSync(path.join(folder, 'web/large.bin'), Buffer.alloc(20 * 1024 * 1024 + 1));
  const web = path.join(folder, 'web');
  assert.deepEqual(await keep(web, 'chat', 't1'), { kept: true, left: [{ path: 'web/large.bin', why: 'large', size: 20 * 1024 * 1024 + 1 }] });
  put(folder, 'web/a.txt', 'two\n');
  put(folder, 'core/a.txt', 'two\n');
  put(folder, 'web/large.bin', 'small now\n');
  await turnOver(web, 'chat', 't1');
  const plan = await whatUndoDoes(web, 'chat', 't1');
  assert.deepEqual([rows(plan), plan.state === 'list' && plan.left.map((one) => one.path)], [[['web/a.txt', 'write', null]], ['web/large.bin']]);
  await undo(web, 'chat', 't1', { token: token(plan) });
  assert.deepEqual([read(folder, 'web/a.txt'), read(folder, 'core/a.txt'), read(folder, 'web/large.bin')], ['one\n', 'two\n', 'small now\n']);
  assert.equal(sh(folder, 'status', '--porcelain'), '?? core/\n?? web/');
});

test('refused beforehand: a submodule, rules, a filter, ignored files where a file has to go', async () => {
  const inner = newRepository({ 'x.txt': 'x\n' }, 'inner');
  const refusal = async (files: Record<string, string>, work: (folder: string) => void) => {
    const folder = newRepository(files);
    await turn(folder, 't1', () => work(folder));
    const plan = await whatUndoDoes(folder, 'chat', 't1');
    return plan.state === 'refused' ? [plan.why, plan.files] : plan;
  };
  assert.deepEqual(await refusal({ 'a.txt': 'a\n' }, (folder) => sh(folder, 'submodule', 'add', '-q', inner, 'part')), ['submodule', ['part']]);
  assert.deepEqual(await refusal({ '.gitignore': 'x\n' }, (folder) => put(folder, '.gitignore', 'y\n')), ['rules', ['.gitignore']]);
  configure('[filter "shout"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n');
  assert.deepEqual(await refusal({ '.gitattributes': '*.loud filter=shout\n', 'a.loud': 'a\n' }, (folder) => put(folder, 'a.loud', 'b\n')), ['filter', ['a.loud']]);
  assert.deepEqual(await refusal({ '.gitignore': 'secret\n', data: 'a file\n' }, (folder) => (rmSync(path.join(folder, 'data')), put(folder, 'data/secret', 'key\n'))), ['in-the-way', ['data']]);
});

test('a file becomes a folder, a link, and back', async () => {
  const folder = newRepository({ thing: 'file\n', 'dir/a.txt': 'a\n', way: 'file\n' });
  await turn(folder, 't1', () => {
    rmSync(path.join(folder, 'thing'));
    put(folder, 'thing/inside.txt', 'new\n');
    rmSync(path.join(folder, 'dir'), { recursive: true });
    put(folder, 'dir', 'file now\n');
    rmSync(path.join(folder, 'way'));
    symlinkSync('/', path.join(folder, 'way'));
  });
  await undo(folder, 'chat', 't1', { token: token(await whatUndoDoes(folder, 'chat', 't1')) });
  assert.deepEqual([read(folder, 'thing'), read(folder, 'dir/a.txt'), read(folder, 'way'), sh(folder, 'status', '--porcelain')], ['file\n', 'a\n', 'file\n', '']);
});

test('a write that fails puts everything back', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  await turn(folder, 't1', () => ['a.txt', 'b.txt', 'new.txt'].forEach((file) => put(folder, file, 'two\n')));
  const plan = await whatUndoDoes(folder, 'chat', 't1');
  const once = path.join(folder, '../failed');
  const giveBack = replaceGit(`case "$*" in *checkout-index*) if [ ! -e "${once}" ]; then touch "${once}"; echo half > a.txt; echo full disk >&2; exit 128; fi;; esac\nexec "$GIT" "$@"`);
  try {
    await assert.rejects(undo(folder, 'chat', 't1', { token: token(plan) }), /full disk/);
  } finally {
    giveBack();
  }
  assert.deepEqual(['a.txt', 'b.txt', 'new.txt'].map((file) => read(folder, file)), ['two\n', 'two\n', 'two\n']);
  assert.deepEqual(await stepsOf(folder, 'undo'), []);
});

test('no Git, not kept, over the time, let go, and too old', async () => {
  const bare = newFolder();
  assert.deepEqual(await keep(bare, 'chat', 't1'), { kept: false, why: 'no-repository' });
  assert.deepEqual(await whatUndoDoes(bare, 'chat', 't1'), { state: 'none', why: 'no-repository' });
  const folder = newRepository();
  assert.deepEqual(await whatUndoDoes(folder, 'chat', 't1'), { state: 'none', why: 'not-kept' });

  let time = 1_800_000_000_000;
  const now = () => time;
  const giveBack = replaceGit('case "$*" in *write-tree*) exec sleep 600;; esac\nexec "$GIT" "$@"');
  try {
    assert.deepEqual(await keep(folder, 'chat', 't1', { budget: 1000, now }), { kept: false, why: 'time' });
  } finally {
    giveBack();
  }
  assert.deepEqual(await keep(folder, 'chat', 't1', { now }), { kept: false, why: 'time' }, 'left alone for a while');
  time += 31 * 60_000;
  assert.equal((await keep(folder, 'Chat/ with .. odd', 'Turn:1', { now })).kept, true);
  assert.equal((await keep(folder, 'chat', 't2', { now })).kept, true);
  const kept = () => sh(folder, 'for-each-ref', '--format=%(refname)', 'refs/cindertrack').split('\n').filter(Boolean).length;
  assert.equal(kept(), 2);
  await forget(folder, 'Chat/ with .. odd');
  assert.equal(kept(), 1);
  time += 31 * 24 * 60 * 60_000;
  assert.equal((await keep(folder, 'new', 't1', { now })).kept, true);
  assert.deepEqual(await whatUndoDoes(folder, 'chat', 't2'), { state: 'none', why: 'not-kept' });
  await forget(folder, 'new', 't1');
  assert.equal(kept(), 0);
});

test('where nobody commits the loose files are packed, and nothing is lost, not even what the person has lost sight of', async () => {
  const folder = newRepository({ 'a.txt': 'one\n' });
  const parts = path.join(newFolder(), 'parts');
  mkdirSync(parts);
  const names = Array.from({ length: 1100 }, (_, at) => path.join(parts, `${at}`));
  for (const name of names) writeFileSync(name, `part ${name}\n`);
  // In no commit and no index: only somebody who still knows its id can find it.
  const ids = execFileSync('git', ['hash-object', '-w', '--stdin-paths'], { cwd: folder, input: names.join('\n'), encoding: 'utf8' }).trim().split('\n');
  const before = theirs(folder);
  const loose = () => Number.parseInt(sh(folder, 'count-objects'));
  assert.ok(loose() > 1100);
  await turn(folder, 't1', () => put(folder, 'a.txt', 'two\n'));
  while (loose() > 50) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(sh(folder, 'cat-file', '-p', ids[500]!), /^part /);
  assert.equal((await whatUndoDoes(folder, 'chat', 't1')).state, 'list');
  assert.deepEqual(theirs(folder), before);
});
