import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { baseOf, defaultBase } from '../base.ts';
import { type Asked, listChanges, oneAtATime } from '../changes.ts';
import { spotOf } from '../look.ts';
import { commit, configure, newFolder, newProject, newRepository, put, sh } from './repositories.ts';

const listed = async (folder: string, asked?: Asked) => listChanges((await spotOf(folder))!, asked);
const short = (all: Awaited<ReturnType<typeof listed>>) => all.files.map((file) => [file.path, file.from, file.how, file.added, file.removed]);

test('staged and not, renamed without a word to Git, new, deleted, program, link, binary: one row each', async () => {
  configure('[diff]\n\trenames = copies\n\tnoprefix = true\n\texternal = false\n[status]\n\tshowUntrackedFiles = no\n');
  const folder = newRepository({ 'a.txt': '1\n2\n3\n4\n5\n', 'both.txt': 'one\n', 'gone.txt': 'gone\n', 'back.txt': 'same\n', 'run.sh': 'x\n', 'b.bin': 'x\0', 'twice.txt': 'one\n' });
  renameSync(path.join(folder, 'a.txt'), path.join(folder, 'z.txt'));
  put(folder, 'both.txt', 'two\n');
  sh(folder, 'add', 'both.txt');
  put(folder, 'both.txt', 'two\nthree\n');
  rmSync(path.join(folder, 'gone.txt'));
  put(folder, 'back.txt', 'other\n');
  sh(folder, 'add', 'back.txt');
  put(folder, 'back.txt', 'same\n');
  chmodSync(path.join(folder, 'run.sh'), 0o755);
  put(folder, 'b.bin', 'y\0');
  symlinkSync('run.sh', path.join(folder, 'link'));
  sh(folder, 'rm', '-q', '--cached', 'twice.txt');
  put(folder, 'twice.txt', 'two\n');
  put(folder, 'deep/new.txt', 'n\n');
  const all = await listed(folder);
  assert.deepEqual(short(all), [
    ['b.bin', null, 'edit', null, null],
    ['both.txt', null, 'edit', 2, 1],
    ['deep/new.txt', null, 'new', 1, 0],
    ['gone.txt', null, 'delete', 0, 1],
    ['link', null, 'new', 1, 0],
    ['run.sh', null, 'edit', 0, 0],
    ['twice.txt', null, 'edit', 1, 1],
    ['z.txt', 'a.txt', 'move', 0, 0],
  ]);
  const row = (name: string) => all.files.find((file) => file.path === name)!;
  assert.deepEqual([row('run.sh').runs, row('link').type, row('b.bin').binary, row('both.txt').staged, row('deep/new.txt').staged], [true, 'link', true, true, false]);
  assert.deepEqual([all.total, all.lines, all.rest, all.branch, all.busy], [8, { added: 5, removed: 3 }, [], 'main', null]);
});

test('no repository, no commit yet, no branch', async () => {
  const folder = newFolder();
  assert.equal(await spotOf(folder), null);
  sh(folder, 'init', '-q');
  put(folder, 'a.txt', 'one\n');
  const first = await listed(folder);
  assert.deepEqual([first.head, first.branch, short(first)], [null, 'main', [['a.txt', null, 'new', 1, 0]]]);
  const id = commit(folder, 'first');
  sh(folder, 'checkout', '-q', '--detach');
  const loose = await listed(folder);
  assert.deepEqual([loose.head, loose.branch, loose.files], [id, null, []]);
});

test('a conflict, a submodule at work, a repository inside', async () => {
  const inner = newRepository({ 'x.txt': 'x\n' }, 'inner');
  const folder = newRepository();
  sh(folder, 'submodule', 'add', '-q', inner, 'part');
  commit(folder, 'part');
  sh(folder, 'checkout', '-qb', 'other');
  commit(folder, 'other', { 'a.txt': 'other\n' });
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'mine', { 'a.txt': 'mine\n' });
  assert.throws(() => sh(folder, 'merge', 'other'));
  put(folder, 'part/x.txt', 'y\n');
  put(folder, 'own/y.txt', 'y\n');
  sh(path.join(folder, 'own'), 'init', '-q');
  commit(path.join(folder, 'own'), 'own');
  const all = await listed(folder);
  assert.equal(all.busy, 'merge');
  assert.deepEqual(all.files.map((file) => [file.path, file.type, file.conflict]), [['a.txt', 'file', true], ['own/', 'repository', false], ['part', 'submodule', false]]);
});

test('odd names, and accents in two forms are one file', async () => {
  const names = ['a "b"\\c.txt', 'two\nlines.txt', '[id].tsx', '-n.txt', ' lead', ':colon.txt', 'café menu.txt'];
  const folder = newRepository({ 'i.tsx': 'i\n' });
  const apart = 'crème.txt'.normalize('NFD');
  sh(folder, '-c', 'core.precomposeUnicode=false', 'update-index', '--add', '--cacheinfo', `100644,${sh(folder, 'rev-parse', 'HEAD:i.tsx')},${apart}`);
  sh(folder, 'commit', '-qm', 'apart');
  put(folder, apart, 'two\n');
  for (const name of names) put(folder, name, 'one\n');
  const { files } = await listed(folder);
  assert.deepEqual(files.map((file) => [file.path, file.how]).toSorted(), [...names.map((name) => [name, 'new']), [apart, 'edit']].toSorted());
});

test('another base: a commit, a branch from where they parted, one that is gone', async () => {
  const { folder } = newProject({ 'a.txt': 'one\n' });
  const began = sh(folder, 'rev-parse', 'HEAD');
  sh(folder, 'checkout', '-qb', 'work');
  commit(folder, 'work', { 'b.txt': 'b\n' });
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'main goes on', { 'a.txt': 'two\n' });
  sh(folder, 'checkout', '-q', 'work');
  put(folder, 'c.txt', 'c\n');
  assert.equal(await defaultBase(folder), 'refs/heads/main');
  for (const base of ['refs/heads/main', 'refs/remotes/origin/main', began]) assert.deepEqual((await listed(folder, { base })).files.map((file) => file.path), ['b.txt', 'c.txt'], base);
  assert.deepEqual(await baseOf(folder, 'refs/heads/gone'), { from: began, branch: 'refs/heads/main', fell: true });
  sh(folder, 'tag', 'v1');
  for (const bad of ['v1', 'main', 'refs/tags/v1', 'refs/heads/main~1', '--help', 'HEAD']) await assert.rejects(baseOf(folder, bad), { code: 'not-understood' }, bad);
});

test('a project inside a repository sees only its own files', async () => {
  const folder = newRepository({ 'web/a.txt': 'a\n', 'core/a.txt': 'a\n' });
  put(folder, 'web/a.txt', 'b\n');
  put(folder, 'core/a.txt', 'b\n');
  put(folder, 'web/n.txt', 'b\n');
  assert.deepEqual(await spotOf(path.join(folder, 'web')), { top: folder, within: 'web/' });
  assert.deepEqual((await listed(path.join(folder, 'web'))).files.map((file) => file.path), ['web/a.txt', 'web/n.txt']);
});

test('white space hidden, a text looked for, and a mark that changes with the file', async () => {
  const folder = newRepository({ 'a.txt': 'one\ntwo\n', 'b.txt': 'one\n' });
  put(folder, 'a.txt', 'one\n   two\n');
  put(folder, 'b.txt', 'a (new) Line.\n');
  put(folder, 'c.txt', 'x\nthe (NEW) line.\n');
  const all = await listed(folder, { hideSpace: true, text: '(new) line.' });
  assert.deepEqual(all.files.map((file) => [file.path, file.onlySpace, file.added, file.hit]), [['a.txt', true, 0, false], ['b.txt', false, 1, true], ['c.txt', false, 2, true]]);
  const marks = async () => (await listed(folder)).files.map((file) => file.mark);
  const before = await marks();
  assert.deepEqual(await marks(), before);
  put(folder, 'b.txt', 'something longer\n');
  const after = await marks();
  assert.deepEqual([after[0] === before[0], after[1] === before[1], after[2] === before[2]], [true, false, true]);
});

test('more than 500 files: edits first, then whole folders of new ones, the smallest first; a large one is not counted', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'two\n');
  for (let at = 0; at < 600; at++) put(folder, `many/${at}`, 'x\n');
  for (let at = 0; at < 400; at++) put(folder, `some/${at}`, 'x\n');
  put(folder, 'few/1', 'x\n');
  const all = await listed(folder);
  assert.deepEqual([all.files.length, all.total, all.lines, all.rest], [402, 1002, null, [{ folder: 'many', files: 600 }]]);
  rmSync(path.join(folder, 'many'), { recursive: true });
  assert.deepEqual((await listed(folder)).lines, { added: 402, removed: 1 });
  writeFileSync(path.join(folder, 'large.log'), Buffer.alloc(10 * 1024 * 1024 + 1, 'line\n'));
  const large = await listed(folder);
  assert.deepEqual([large.files.find((file) => file.path === 'large.log')!.added, large.lines], [null, null]);
});

test('a repository of 50,000 files', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  const files = Array.from({ length: 50_000 }, (_, at) => `M 100644 :1 folder ${at % 200}/file ${at}.txt\n`).join('');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: folder, input: `blob\nmark :1\ndata 4\none\n\ncommit refs/heads/main\ncommitter P <p@e> 0 +0000\ndata 1\nx\n${files}\n` });
  sh(folder, 'reset', '-q', '--hard');
  put(folder, 'folder 7/file 7.txt', 'two\n');
  put(folder, 'new.txt', 'two\n');
  const index = statSync(path.join(folder, '.git/index')).mtimeMs;
  assert.deepEqual(short(await listed(folder)), [['folder 7/file 7.txt', null, 'edit', 1, 1], ['new.txt', null, 'new', 1, 0]]);
  assert.equal(statSync(path.join(folder, '.git/index')).mtimeMs, index);
});

test('one reading at a time for a folder, and one more for all who asked meanwhile', async () => {
  const ask = oneAtATime();
  const begun: string[] = [];
  const ends: (() => void)[] = [];
  const read = (name: string) => () => new Promise<string>((resolve) => (begun.push(name), ends.push(() => resolve(name))));
  const first = ask('folder', 'same', read('1'));
  await new Promise(setImmediate);
  const later = [2, 3, 4].map((at) => ask('folder', 'same', read(String(at))));
  const elsewhere = ask('other', 'same', read('other'));
  await new Promise(setImmediate);
  assert.deepEqual(begun, ['1', 'other']);
  ends[0]!();
  ends[1]!();
  assert.deepEqual([await first, await elsewhere], ['1', 'other']);
  await new Promise(setImmediate);
  assert.deepEqual(begun, ['1', 'other', '2']);
  ends[2]!();
  assert.deepEqual(await Promise.all(later), ['2', '2', '2']);
  await assert.rejects(ask('folder', 'same', () => Promise.reject(new Error('no'))), /no/);
  assert.equal(await ask('folder', 'same', async () => 'goes on'), 'goes on');
});

test('a file in a folder nobody may read is not a deleted one', { skip: process.getuid?.() === 0 }, async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'closed/b.txt': 'one\n', 'gone/c.txt': 'one\n' });
  put(folder, 'a.txt', 'two\n');
  rmSync(path.join(folder, 'gone'), { recursive: true });
  chmodSync(path.join(folder, 'closed'), 0o000);
  try {
    const all = await listed(folder);
    assert.deepEqual(all.files.map((file) => [file.path, file.how]), [['a.txt', 'edit'], ['gone/c.txt', 'delete']]);
    assert.deepEqual([all.total, all.lines], [2, { added: 1, removed: 2 }]);
  } finally {
    chmodSync(path.join(folder, 'closed'), 0o755);
  }
});
