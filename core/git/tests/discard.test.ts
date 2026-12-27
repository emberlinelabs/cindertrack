import assert from 'node:assert/strict';
import { existsSync, mkdirSync, renameSync, rmSync, truncateSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { listChanges } from '../changes.ts';
import { bringBack, discard } from '../discard.ts';
import { spotOf } from '../look.ts';
import { stepsOf } from '../steps.ts';
import { whatComesBack } from '../undo.ts';
import { newFolder, newRepository, put, read, sh } from './repositories.ts';

const chosen = async (folder: string, ...files: string[]) => (await listChanges((await spotOf(folder))!)).files.filter((file) => files.includes(file.path));
const drop = async (folder: string, ...files: string[]) => discard(folder, await chosen(folder, ...files));
const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall').split('\n').filter(Boolean);
const back = async (folder: string, step: string, also: string[] = []) => {
  const plan = await whatComesBack(folder, step);
  return bringBack(folder, step, { token: plan.state === 'list' ? plan.token : '', also });
};

test('changed, deleted, renamed, new, and only told to Git: each goes its way, the rest stays, and all of it comes back', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'gone.txt': 'gone\n', 'old.txt': 'a text long enough\n', 'kept.txt': 'one\n', 'half.txt': 'one\n' });
  put(folder, 'a.txt', 'two\n');
  rmSync(path.join(folder, 'gone.txt'));
  renameSync(path.join(folder, 'old.txt'), path.join(folder, 'renamed.txt'));
  put(folder, 'new/n.txt', 'new\n');
  put(folder, 'told.txt', 'told\n');
  put(folder, 'half.txt', 'staged\n');
  put(folder, 'kept.txt', 'staged\n');
  sh(folder, 'add', 'told.txt', 'half.txt', 'kept.txt');
  put(folder, 'half.txt', 'further\n');
  put(folder, 'mine.txt', 'mine\n');
  const before = status(folder);

  const done = await drop(folder, 'a.txt', 'gone.txt', 'renamed.txt', 'new/n.txt', 'told.txt', 'half.txt');
  assert.deepEqual(status(folder), ['M  kept.txt', '?? mine.txt', '?? told.txt']);
  assert.deepEqual(['a.txt', 'gone.txt', 'old.txt', 'told.txt', 'half.txt'].map((file) => read(folder, file)), ['one\n', 'gone\n', 'a text long enough\n', 'told\n', 'one\n']);
  assert.equal(existsSync(path.join(folder, 'new')), false);

  assert.ok(done.state === 'done' && done.step);
  assert.deepEqual((await stepsOf(folder, 'discard')).map((step) => step.id), [done.step]);
  assert.equal((await back(folder, done.step)).state, 'done');
  // The new file that was only told to Git was not touched, and is not told to it again.
  assert.deepEqual(status(folder), before.map((line) => (line === 'A  told.txt' ? '?? told.txt' : line)).toSorted((a, b) => (a.startsWith('??') ? 1 : 0) - (b.startsWith('??') ? 1 : 0) || (a.slice(3) < b.slice(3) ? -1 : 1)));
  assert.equal(sh(folder, 'show', ':half.txt'), 'staged');
  assert.deepEqual(await stepsOf(folder, 'discard'), []);
});

test('what changed since the list was drawn is not touched, nor is anything else', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  put(folder, 'a.txt', 'two\n');
  rmSync(path.join(folder, 'b.txt'));
  const seen = await chosen(folder, 'a.txt', 'b.txt');
  put(folder, 'b.txt', 'something new in its place\n');
  assert.deepEqual(await discard(folder, seen), { state: 'changed', files: ['b.txt'] });
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'b.txt')], ['two\n', 'something new in its place\n']);
  assert.deepEqual(await discard(folder, [{ path: 'never.txt', mark: 'x' }]), { state: 'changed', files: ['never.txt'] });
});

test('a file written since keeps its text when the rest comes back', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  put(folder, 'a.txt', 'two\n');
  put(folder, 'b.txt', 'two\n');
  const done = await drop(folder, 'a.txt', 'b.txt');
  put(folder, 'b.txt', 'three\n');
  assert.ok(done.state === 'done' && done.step);
  const some = await back(folder, done.step);
  assert.deepEqual([some.state === 'done' && some.files, read(folder, 'b.txt')], [['a.txt'], 'three\n']);
  assert.equal((await back(folder, done.step, ['b.txt'])).state, 'done');
  assert.equal(read(folder, 'b.txt'), 'two\n');
});

test('over 200 MB together it asks first, and keeps what fits', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'two\n');
  put(folder, 'large.bin', '');
  truncateSync(path.join(folder, 'large.bin'), 200 * 1024 * 1024);
  const rows = await chosen(folder, 'a.txt', 'large.bin');
  assert.deepEqual(await discard(folder, rows), { state: 'too-large', files: ['large.bin'], size: 200 * 1024 * 1024 + 4 });
  assert.equal(read(folder, 'a.txt'), 'two\n');
  const done = await discard(folder, rows, { evenLost: ['large.bin'] });
  assert.ok(done.state === 'done' && done.step);
  assert.deepEqual([done.lost, status(folder)], [['large.bin'], []]);
  await back(folder, done.step);
  assert.deepEqual(status(folder), [' M a.txt']);
});

test('refused: a conflict, a repository inside, a folder with other files in the place of a file', async () => {
  const folder = newRepository({ thing: 'file\n' });
  mkdirSync(path.join(folder, 'own'));
  sh(path.join(folder, 'own'), 'init', '-q');
  put(folder, 'own/x', 'x\n');
  await assert.rejects(drop(folder, 'own/'), { stuck: { kind: 'dirty', why: 'repository', files: ['own/'], folder } });
  rmSync(path.join(folder, 'thing'));
  put(folder, 'thing/inside.txt', 'new\n');
  await assert.rejects(drop(folder, 'thing'), { stuck: { kind: 'dirty', why: 'untracked', files: ['thing'], folder } });
  assert.equal(read(folder, 'thing/inside.txt'), 'new\n');
  assert.equal((await drop(folder, 'thing', 'thing/inside.txt')).state, 'done');
  assert.equal(read(folder, 'thing'), 'file\n');
});

test('before the first commit', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'a.txt', 'one\n');
  put(folder, 'b.txt', 'one\n');
  sh(folder, 'add', 'a.txt');
  const done = await drop(folder, 'a.txt', 'b.txt');
  assert.deepEqual(status(folder), ['?? a.txt']);
  assert.ok(done.state === 'done' && done.step);
  await back(folder, done.step);
  assert.deepEqual(status(folder), ['?? a.txt', '?? b.txt']);
});
