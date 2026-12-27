import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listChanges } from '../changes.ts';
import { commitOnly, takeBackCommit } from '../commit.ts';
import { spotOf } from '../look.ts';
import { RunError } from '../run.ts';
import { commit, hook, newFolder, newProject, newRepository, put, replaceGit, sh } from './repositories.ts';

const order = { branch: 'main', message: 'chosen', large: [], evenStaged: true };
const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall').split('\n').filter(Boolean);

test('exactly the chosen files as they are on disk; what else is staged stays staged', async () => {
  const folder = newRepository({ 'half.txt': 'one\n', 'other.txt': 'one\n', 'old.txt': 'a text long enough\n', 'taken.txt': 'one\n' });
  put(folder, 'half.txt', 'staged\n');
  put(folder, 'other.txt', 'staged\n');
  sh(folder, 'add', '-A');
  put(folder, 'half.txt', 'on disk\n');
  sh(folder, 'rm', '-q', '--cached', 'taken.txt');
  put(folder, 'taken.txt', 'two\n');
  renameSync(path.join(folder, 'old.txt'), path.join(folder, '[id] "new".txt'));
  put(folder, 'late.txt', 'nobody has seen it\n');
  const rows = (await listChanges((await spotOf(folder))!)).files.filter((file) => !['other.txt', 'late.txt'].includes(file.path));
  await commitOnly(folder, [...rows.flatMap((file) => [file.path, file.from ?? file.path]), 'gone meanwhile.txt'], order);
  assert.deepEqual(status(folder), ['M  other.txt', '?? late.txt']);
  assert.deepEqual([sh(folder, 'show', 'HEAD:half.txt'), sh(folder, 'show', 'HEAD:taken.txt')], ['on disk', 'two']);
  assert.match(sh(folder, 'show', '--format=', '--name-status', '-M', 'HEAD'), /R100\told\.txt/);
});

test('a hook that refuses leaves the index as it was, also for a file taken out of Git', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'taken.txt': 'one\n' });
  put(folder, 'a.txt', 'staged\n');
  sh(folder, 'add', 'a.txt');
  sh(folder, 'rm', '-q', '--cached', 'taken.txt');
  put(folder, 'a.txt', 'on disk\n');
  put(folder, 'new.txt', 'new\n');
  const before = sh(folder, 'ls-files', '-s');
  hook(folder, 'pre-commit', 'echo "not like this" >&2; exit 1');
  await assert.rejects(commitOnly(folder, ['a.txt', 'taken.txt', 'new.txt'], order), { stuck: { kind: 'hook', hook: 'commit', said: 'not like this' } });
  assert.equal(sh(folder, 'ls-files', '-s'), before);
});

test('what somebody else has committed meanwhile is not told as a commit of the person, who would take that back', async () => {
  const folder = newRepository();
  commit(folder, 'the agent', { 'a.txt': 'two\n' });
  await assert.rejects(commitOnly(folder, ['a.txt'], order), { code: 'moved', message: 'Nothing in these files is left to commit.' });
});

test('the first commit, and taking the last one back while it is only here', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'a.txt', 'one\n');
  put(folder, 'b.txt', 'one\n');
  const first = await commitOnly(folder, ['a.txt'], order);
  assert.deepEqual(status(folder), ['?? b.txt']);
  await assert.rejects(takeBackCommit(folder, '0'.repeat(40)), { code: 'moved' });
  await takeBackCommit(folder, first);
  assert.deepEqual(status(folder), ['A  a.txt', '?? b.txt']);

  const { folder: shared } = newProject();
  await assert.rejects(takeBackCommit(shared, sh(shared, 'rev-parse', 'HEAD')), { code: 'pushed' });
  const mine = commit(shared, 'mine', { 'a.txt': 'two\n' });
  await takeBackCommit(shared, mine);
  assert.deepEqual(status(shared), ['M  a.txt']);
  rmSync(path.join(shared, 'a.txt'));
});

test('a file whose name is no UTF-8 goes along, and one Git does not find is not blamed on a hook', async () => {
  const folder = newRepository({ 'a.txt': 'one\n' });
  const id = sh(folder, 'rev-parse', 'HEAD:a.txt');
  // Not every disk takes such a name; the index does, and to have no file there is a deletion.
  execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: folder, input: Buffer.from(`100644 ${id}\tcaf\xe9.txt\0`, 'latin1') });
  sh(folder, 'commit', '-qm', 'an odd name');
  put(folder, 'a.txt', 'two\n');
  const rows = (await listChanges((await spotOf(folder))!)).files.map((file) => file.path);
  assert.deepEqual(rows, ['a.txt', 'caf\ufffd.txt']);
  await commitOnly(folder, rows, order);
  assert.deepEqual(status(folder), []);
  assert.equal(sh(folder, 'ls-tree', '-r', '--name-only', 'HEAD'), 'a.txt');

  put(folder, 'a.txt', 'three\n');
  const giveBack = replaceGit('case " $* " in *" commit "*) echo "error: pathspec \'x\' did not match any file(s) known to git" >&2; exit 1;; esac; exec "$GIT" "$@"');
  try {
    await assert.rejects(commitOnly(folder, ['a.txt'], order), (error: Error) => error instanceof RunError && /did not match/.test(error.said));
  } finally {
    giveBack();
  }
});
