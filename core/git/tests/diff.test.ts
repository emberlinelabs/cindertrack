import { most } from '../hunks.ts';
import assert from 'node:assert/strict';
import { chmodSync, closeSync, copyFileSync, openSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { onDisk, readDiff, readLines, readPicture, whoWrote } from '../diff.ts';
import { commit, newFolder, newRepository, put, sh } from './repositories.ts';

const now = { from: 'HEAD', to: null };
const text = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => `${from + at}\n`).join('');

test('a rename with an edit, a mode, a link, a binary, a copy: each says what it is, and the person\'s index stays', async () => {
  const folder = newRepository({ 'a.txt': text(1, 60), 'run.sh': 'echo\n', 'picture.bin': 'x\0y', 'word.txt': 'word\n' });
  const index = statSync(path.join(folder, '.git/index')).mtimeMs;
  renameSync(path.join(folder, 'a.txt'), path.join(folder, 'new name.txt'));
  put(folder, 'new name.txt', `${text(1, 60)}61\n`);
  chmodSync(path.join(folder, 'run.sh'), 0o755);
  put(folder, 'picture.bin', 'x\0z');
  copyFileSync(path.join(folder, 'word.txt'), path.join(folder, 'copy.txt'));
  rmSync(path.join(folder, 'word.txt'));
  symlinkSync('run.sh', path.join(folder, 'word.txt'));

  const [moved, ...none] = await readDiff(folder, { path: 'new name.txt', from: 'a.txt' }, now);
  assert.deepEqual(none, []);
  assert.deepEqual([moved!.how, moved!.from, moved!.path, moved!.added, moved!.removed], ['move', 'a.txt', 'new name.txt', 1, 0]);
  assert.deepEqual(moved!.hunks[0], { old: 58, new: 58, heading: '', lines: [' 58', ' 59', ' 60', '+61'], cut: [] });

  const [mode] = await readDiff(folder, { path: 'run.sh' }, now);
  assert.deepEqual([mode!.path, mode!.modes, mode!.hunks], ['run.sh', { old: '100644', new: '100755' }, []]);
  const [binary] = await readDiff(folder, { path: 'picture.bin' }, now);
  assert.deepEqual([binary!.binary, binary!.hunks], [true, []]);
  const [copy] = await readDiff(folder, { path: 'copy.txt' }, now);
  assert.deepEqual([copy!.how, copy!.from, copy!.added], ['new', null, 1]);
  const link = await readDiff(folder, { path: 'word.txt' }, now);
  assert.deepEqual(link.map(({ how, modes }) => [how, modes.old ?? modes.new]), [['delete', '100644'], ['new', '120000']]);
  assert.deepEqual(link[1]!.hunks[0]!.lines, ['+run.sh', '\\']);
  assert.equal(statSync(path.join(folder, '.git/index')).mtimeMs, index);
});

test('odd names: quotes, line ends, brackets, a dash in front, accents in both forms', async () => {
  const names = ['a "b"\\c.txt', 'two\nlines.txt', '[id].tsx', '-n.txt', ' lead', 'café menu.txt'.normalize('NFC'), 'other café.txt'.normalize('NFD')];
  const folder = newRepository({ 'i.tsx': 'i\n', ...Object.fromEntries(names.map((name) => [name, 'one\n'])) });
  // As it comes from a computer where Git keeps the name as it is.
  const apart = 'crème.txt'.normalize('NFD');
  sh(folder, '-c', 'core.precomposeUnicode=false', 'update-index', '--add', '--cacheinfo', `100644,${sh(folder, 'rev-parse', 'HEAD:i.tsx')},${apart}`);
  sh(folder, 'commit', '-qm', 'apart');
  put(folder, apart, 'two\n');
  for (const name of names) put(folder, name, 'two\n');
  put(folder, 'i.tsx', 'other\n');
  for (const name of names) {
    const [file, ...more] = await readDiff(folder, { path: name }, now).then(async (found) => (found.length ? found : readDiff(folder, { path: name.normalize('NFC') }, now)));
    assert.deepEqual([file?.path.normalize('NFC'), file?.how, file?.hunks[0]?.lines, more.length], [name.normalize('NFC'), 'edit', ['-one', '+two'], 0], JSON.stringify(name));
  }
  const [file] = await readDiff(folder, { path: apart }, now);
  assert.deepEqual([file?.path, file?.hunks[0]?.lines], [apart, ['-i', '+two']]);
});

test('no commit yet, and a submodule', async () => {
  const inner = newRepository({ 'x.txt': 'x\n' }, 'inner');
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'first.txt', 'one\n');
  const { emptyTree } = await import('../diff.ts');
  const [first] = await readDiff(folder, { path: 'first.txt' }, { from: await emptyTree(folder), to: null });
  assert.deepEqual([first!.how, first!.added], ['new', 1]);
  sh(folder, 'submodule', 'add', '-q', inner, 'part');
  commit(folder, 'with a submodule');
  const was = sh(path.join(folder, 'part'), 'rev-parse', 'HEAD');
  const is = commit(path.join(folder, 'part'), 'further', { 'x.txt': 'y\n' });
  const [part] = await readDiff(folder, { path: 'part' }, now);
  assert.equal(part!.modes.new, '160000');
  assert.deepEqual(part!.hunks[0]!.lines, [`-Subproject commit ${was}`, `+Subproject commit ${is}`]);
});

test('a file of a million changed lines is counted to its end and held only in part', async () => {
  const folder = newRepository({ 'big.txt': '' });
  const file = openSync(path.join(folder, 'big.txt'), 'w');
  const block = 'a line of the big file\n'.repeat(10_000);
  for (let at = 0; at < 100; at++) writeSync(file, block);
  closeSync(file);
  const [big] = await readDiff(folder, { path: 'big.txt' }, now);
  assert.equal(big!.added, 1_000_000);
  assert.equal(big!.hunks[0]!.lines.length, 10_000);
  assert.equal(big!.left, 990_000);
  assert.deepEqual(await readLines(folder, 'big.txt', null, 999_999, 1_000_020), ['a line of the big file', 'a line of the big file']);
});

test('of wide lines fewer are held, and those left out are counted', async () => {
  const folder = newRepository({ 'wide.txt': '' });
  put(folder, 'wide.txt', `${'w'.repeat(most.line)}\n`.repeat(200));
  const [wide] = await readDiff(folder, { path: 'wide.txt' }, now);
  const held = wide!.hunks[0]!.lines.length;
  assert.equal(held, most.characters / most.line);
  assert.equal(held + wide!.left, 200);
});

test('white space hidden, stretches of both sides, and nothing behind a link', async () => {
  const folder = newRepository({ 'a.txt': 'one\ntwo\r\nthree' });
  assert.deepEqual(await readLines(folder, 'a.txt', 'HEAD', 2, 9), ['two\r', 'three']);
  put(folder, 'a.txt', 'one\n  two\nthree');
  assert.deepEqual(await readLines(folder, 'a.txt', null, 1, 2), ['one', '  two']);
  assert.equal((await readDiff(folder, { path: 'a.txt' }, now))[0]!.hunks.length, 1);
  assert.deepEqual(await readDiff(folder, { path: 'a.txt' }, now, true), []);
  const outside = newFolder();
  put(outside, 'secret.txt', 'secret\n');
  symlinkSync(outside, path.join(folder, 'way'));
  assert.deepEqual(await readLines(folder, 'way/secret.txt', null, 1, 9), []);
  assert.deepEqual(await readLines(folder, '../a.txt', null, 1, 9), []);
  assert.equal(onDisk(folder, 'a.txt'), path.join(folder, 'a.txt'));
});

test('pictures: both sides, only those there are, and not above 20 MB', async () => {
  const folder = newRepository({ 'a.PNG': 'old' });
  put(folder, 'a.PNG', 'newer');
  const bytes = async (at: string | null) => {
    const found = await readPicture(folder, 'a.PNG', at);
    return found.state === 'here' ? [found.type, String(found.bytes)] : found.state;
  };
  assert.deepEqual(await bytes('HEAD'), ['image/png', 'old']);
  assert.deepEqual(await bytes(null), ['image/png', 'newer']);
  assert.deepEqual(await readPicture(folder, 'b.png', 'HEAD'), { state: 'none' });
  writeFileSync(path.join(folder, 'b.png'), Buffer.alloc(20 * 1024 * 1024 + 1));
  assert.deepEqual(await readPicture(folder, 'b.png', null), { state: 'too-large', size: 20 * 1024 * 1024 + 1 });
});

test('who wrote what, with the lines nobody committed yet', async () => {
  const folder = newRepository({ 'a b.txt': 'one\ntwo\n' });
  const first = sh(folder, 'rev-parse', 'HEAD');
  put(folder, 'a b.txt', 'one\nmine\ntwo\n');
  const { runs, commits } = await whoWrote(folder, 'a b.txt');
  assert.deepEqual(runs.map((run) => [run.line, run.count, run.commit === first]), [[1, 1, true], [2, 1, false], [3, 1, true]]);
  assert.deepEqual([commits[first]!.author, commits[first]!.subject], ['Person', 'first']);
  assert.match(runs[1]!.commit, /^0+$/);
});
