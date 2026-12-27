import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { hashOf } from '../read.ts';
import { createWriter } from '../write.ts';
import { openProject, refused } from './help.ts';

async function openWriter(t: TestContext, files: Record<string, string> = {}) {
  const project = openProject(t, files);
  const room = await project.places.room(project.folder);
  const has = (name: string) => readFileSync(path.join(project.folder, name), 'utf8');
  /** Nothing unfinished is left behind. */
  const names = (where = '') => readdirSync(path.join(project.folder, where)).sort();
  return { ...project, room, has, names, writer: createWriter(project.places) };
}
const version = (text: string) => hashOf(Buffer.from(text));
const save = (text: string, before: string | null, encoding = 'utf-8' as const) => ({ text, encoding, hash: before === null ? null : version(before) });

test('a text is saved over the one that was read, with its rights, through a link inside, and never over another', async (t) => {
  const { writer, room, folder, has, names } = await openWriter(t, { 'run.sh': 'one' });
  chmodSync(path.join(folder, 'run.sh'), 0o754);
  symlinkSync('run.sh', path.join(folder, 'link'));
  const saved = await writer.save(room, 'link', save('two', 'one'));
  assert.deepEqual([has('run.sh'), saved.hash, saved.size], ['two', version('two'), 3]);
  assert.equal(statSync(path.join(folder, 'run.sh')).mode & 0o777, 0o754);
  assert.equal(readlinkSync(path.join(folder, 'link')), 'run.sh');
  writeFileSync(path.join(folder, 'run.sh'), 'theirs');
  await assert.rejects(writer.save(room, 'run.sh', save('mine', 'two')), (error: any) => error.code === 'changed' && error.more.version.hash === version('theirs'));
  assert.equal(has('run.sh'), 'theirs');
  await writer.save(room, 'run.sh', save('mine', 'theirs'));
  assert.deepEqual(names(), ['link', 'run.sh']);
});

test('the content decides, not the time: the same time with another text is a change, another time with the same text is none', async (t) => {
  const { writer, room, folder, has } = await openWriter(t, { 'run.sh': 'one' });
  const file = path.join(folder, 'run.sh');
  const { atime, mtime } = statSync(file);
  writeFileSync(file, 'ONE');
  utimesSync(file, atime, mtime);
  await refused(writer.save(room, 'run.sh', save('x', 'one')), 'changed');
  utimesSync(file, 1, 1);
  await writer.save(room, 'run.sh', save('x', 'ONE'));
  assert.equal(has('run.sh'), 'x');
});

test('of two that save at once one wins and the other hears of it', async (t) => {
  const { writer, room, has } = await openWriter(t, { 'run.sh': 'one' });
  const ends = await Promise.allSettled(['a', 'b', 'c'].map((text) => writer.save(room, 'run.sh', save(text, 'one'))));
  const [won, ...more] = ends.flatMap((end, n) => (end.status === 'fulfilled' ? ['abc'[n]] : []));
  assert.deepEqual([more, has('run.sh')], [[], won]);
  assert.deepEqual(ends.flatMap((end) => (end.status === 'rejected' ? [end.reason.code] : [])), ['changed', 'changed']);
});

test('the coding a file had is kept; a second name of the same file stays one', async (t) => {
  const { writer, room, folder } = await openWriter(t, { a: 'one' });
  linkSync(path.join(folder, 'a'), path.join(folder, 'b'));
  await writer.save(room, 'a', { text: '€', encoding: 'utf-16be', hash: version('one') });
  assert.deepEqual([...readFileSync(path.join(folder, 'b'))], [0xfe, 0xff, 0x20, 0xac]);
});

test('nothing is written outside, into version control, or into what is for reading only', async (t) => {
  const { writer, room, folder, top, put } = await openWriter(t, { '.git/config': 'x', shut: 'x' });
  put('tmp/log', 'x');
  symlinkSync(path.join(top, 'secret.txt'), path.join(folder, 'out'));
  symlinkSync(top, path.join(folder, 'up'));
  chmodSync(path.join(folder, 'shut'), 0o444);
  await refused(writer.save(room, 'out', save('x', 'secret')), 'outside');
  await refused(writer.save(room, '../secret.txt', save('x', 'secret')), 'outside');
  await refused(writer.save(room, path.join(top, 'tmp/log'), save('y', 'x')), 'outside');
  await refused(writer.save(room, '.git/config', save('y', 'x')), 'closed');
  await refused(writer.save(room, 'up/new', save('y', null)), 'outside');
  if (process.getuid?.() !== 0) await refused(writer.save(room, 'shut', save('y', 'x')), 'no-permission');
  await refused(writer.makeFolder(room, 'up/new'), 'outside');
  await refused(writer.upload(room, 'up/new', Readable.from(['x']), {}), 'outside');
  await refused(writer.move(room, 'shut', '../shut'), 'outside');
  await refused(writer.copy(room, 'shut', '.git/shut'), 'closed');
  assert.deepEqual([readFileSync(path.join(top, 'secret.txt'), 'utf8'), readdirSync(top).sort()], ['secret', ['app', 'home', 'secret.txt', 'tmp']]);
});

test('new files and folders; one that was deleted meanwhile can be written again', async (t) => {
  const { writer, room, has, names } = await openWriter(t, { a: 'one' });
  const made = await writer.save(room, 'new.ts', save('text', null));
  assert.deepEqual([has('new.ts'), made.hash], ['text', version('text')]);
  await refused(writer.save(room, 'a', save('x', null)), 'exists');
  await refused(writer.save(room, 'gone', save('x', 'one')), 'gone');
  await writer.makeFolder(room, 'd');
  await refused(writer.makeFolder(room, 'd'), 'exists');
  await refused(writer.makeFolder(room, 'none/d'), 'gone');
  for (const name of ['.git', 'd/.HG']) await refused(writer.makeFolder(room, name), 'closed');
  assert.deepEqual(names(), ['a', 'd', 'new.ts']);
});

test('rename and move: nothing is written over, only case can change, a link moves as itself, no folder into itself', async (t) => {
  const { writer, room, folder, has, names } = await openWriter(t, { 'a.txt': 'a', 'b.txt': 'b', 'd/x': 'x', 'e/y': '' });
  symlinkSync('../secret.txt', path.join(folder, 'link'));
  assert.equal((await writer.move(room, 'a.txt', 'd/a.txt')).path, 'd/a.txt');
  await refused(writer.move(room, 'b.txt', 'd/a.txt'), 'exists');
  assert.equal((await writer.move(room, 'b.txt', 'd/a.txt', 'both')).path, 'd/a 2.txt');
  assert.deepEqual([has('d/a.txt'), has('d/a 2.txt')], ['a', 'b']);
  await writer.move(room, 'd/a 2.txt', 'd/a.txt', 'replace');
  assert.equal(has('d/a.txt'), 'b');
  await refused(writer.move(room, 'd/x', 'e', 'replace'), 'exists', 'a folder is not replaced');
  await refused(writer.move(room, 'e', 'd'), 'exists');
  assert.equal((await writer.move(room, 'd/a.txt', 'd/A.txt')).path, 'd/A.txt');
  assert.deepEqual(names('d'), ['A.txt', 'x']);
  await writer.move(room, 'link', 'd/link');
  assert.equal(readlinkSync(path.join(folder, 'd/link')), '../secret.txt');
  await refused(writer.move(room, 'd', 'd/in'), 'into-itself');
  await refused(writer.copy(room, 'd', 'd/in'), 'into-itself');
  await refused(writer.move(room, '', 'x'), 'whole-project');
  await writer.move(room, 'd', 'f');
  assert.deepEqual(names(), ['e', 'f']);
});

test('a copy holds everything, with its rights and its links as they are', async (t) => {
  const { writer, room, folder, names } = await openWriter(t, { 'd/deep/run': 'x' });
  chmodSync(path.join(folder, 'd/deep/run'), 0o755);
  symlinkSync('deep/run', path.join(folder, 'd/link'));
  if (process.platform !== 'win32') execFileSync('mkfifo', [path.join(folder, 'd/pipe')]);
  assert.equal((await writer.copy(room, 'd', 'd', 'both')).path, 'd 2');
  assert.equal(readlinkSync(path.join(folder, 'd 2/link')), 'deep/run');
  assert.equal(statSync(path.join(folder, 'd 2/deep/run')).mode & 0o777, 0o755);
  assert.deepEqual([names(), names('d 2')], [['d', 'd 2'], ['deep', 'link']]);
});

test('an upload stands there whole or not at all, and over another file only when told so', async (t) => {
  const { writer, room, has, names } = await openWriter(t, { 'a.txt': 'old' });
  const send = (name: string, ...pieces: string[]) => Readable.from(pieces.map((piece) => Buffer.from(piece)));
  await writer.upload(room, 'in/deep/b.txt', send('', 'one ', 'two'), {});
  assert.equal(has('in/deep/b.txt'), 'one two');
  let read = false;
  const untouched = Readable.from((async function* () { read = true; yield Buffer.from('x'); })());
  await refused(writer.upload(room, 'a.txt', untouched, {}), 'exists');
  assert.equal(read, false, 'refused before it is sent');
  assert.equal((await writer.upload(room, 'a.txt', send('', 'new'), { exists: 'both' })).path, 'a 2.txt');
  await writer.upload(room, 'a.txt', send('', 'new'), { exists: 'replace' });
  assert.equal(has('a.txt'), 'new');
  await refused(writer.upload(room, 'big', send('', '12345', '67890'), { most: 9 }), 'too-large');
  await assert.rejects(writer.upload(room, 'broken', Readable.from((async function* () { yield Buffer.from('half'); throw new Error('the line broke'); })()), {}), /the line broke/);
  await refused(writer.upload(room, '../x', send('', 'x'), {}), 'outside');
  await refused(writer.upload(room, 'in/../../x', send('', 'x'), {}), 'outside');
  assert.deepEqual(names(), ['a 2.txt', 'a.txt', 'in']);
});

test('when something changes beside it, a step is undone and done again, and what was there loses nothing', async (t) => {
  const { places, room, has, names } = await openWriter(t, { 'in/keep.txt': 'keep', 'a.txt': 'one' });
  const writer = createWriter({
    ...places,
    async still(place, work, undo) {
      await undo?.(await work());
      return places.still(place, work, undo);
    },
  });
  await writer.upload(room, 'in/new.txt', Readable.from([Buffer.from('x')]), {});
  await writer.upload(room, 'fresh/new.txt', Readable.from([Buffer.from('x')]), {});
  await writer.save(room, 'new.txt', save('x', null));
  await writer.save(room, 'a.txt', save('two', 'one'));
  await writer.copy(room, 'in', 'copy');
  await writer.makeFolder(room, 'made');
  assert.deepEqual([names('in'), names('copy'), has('a.txt')], [['keep.txt', 'new.txt'], ['keep.txt', 'new.txt'], 'two']);
  assert.deepEqual(names(), ['a.txt', 'copy', 'fresh', 'in', 'made', 'new.txt']);
});

test('a folder that became a link outside takes and gives nothing', async (t) => {
  const { places, room, folder, top, put } = await openWriter(t, { 'd/a': 'mine', b: 'b' });
  put('else/a', 'theirs');
  // The swap comes after the first look, which is when `slot` has answered.
  const swapped = createWriter({
    ...places,
    async slot(where, asked) {
      const place = await places.slot(where, asked);
      if (asked === 'd/a' && existsSync(path.join(folder, 'd/a')) && !lstatSync(path.join(folder, 'd')).isSymbolicLink()) {
        renameSync(path.join(folder, 'd'), path.join(folder, 'was'));
        symlinkSync(path.join(top, 'else'), path.join(folder, 'd'));
      }
      return place;
    },
  });
  await refused(swapped.move(room, 'd/a', 'c'), 'outside');
  assert.equal(readFileSync(path.join(top, 'else/a'), 'utf8'), 'theirs');
  rmSync(path.join(folder, 'd'));
  renameSync(path.join(folder, 'was'), path.join(folder, 'd'));
  await refused(swapped.move(room, 'b', 'd/a', 'replace'), 'outside');
  assert.deepEqual([readFileSync(path.join(top, 'else/a'), 'utf8'), readFileSync(path.join(folder, 'b'), 'utf8')], ['theirs', 'b']);
});

test('names with line breaks, quotes and Vietnamese are names like others', async (t) => {
  const { writer, room, names } = await openWriter(t);
  for (const name of ['new\nline', 'qu"o\'te', '-rf', 'café'.normalize('NFC')]) {
    await writer.save(room, name, save('x', null));
    assert.equal((await writer.move(room, name, `${name}2`)).path.normalize('NFC'), `${name}2`);
  }
  assert.equal(names().length, 4);
  await refused(writer.save(room, 'x'.repeat(300), save('x', null)), 'bad-name');
});

test('a full disk loses nothing, and a move to another disk works', { skip: process.platform !== 'darwin' && 'made with a disk image of macOS' }, async (t) => {
  const { writer, room, folder, top, has, names } = await openWriter(t, { 'small.txt': 'small', 'big.bin': 'x'.repeat(4_000_000), 'd/run': 'x' });
  mkdirSync(path.join(folder, 'disk'));
  const image = path.join(top, 'disk.dmg');
  execFileSync('hdiutil', ['create', '-size', '2m', '-fs', 'HFS+', '-volname', 'small', image], { stdio: 'pipe' });
  execFileSync('hdiutil', ['attach', image, '-nobrowse', '-mountpoint', path.join(folder, 'disk')], { stdio: 'pipe' });
  const inDisk = () => names('disk').filter((name) => !name.startsWith('.fsevents') && name !== '.Trashes');
  try {
    chmodSync(path.join(folder, 'd/run'), 0o755);
    await writer.move(room, 'd', 'disk/d');
    assert.deepEqual([existsSync(path.join(folder, 'd')), statSync(path.join(folder, 'disk/d/run')).mode & 0o777], [false, 0o755]);
    await writer.move(room, 'small.txt', 'disk/a.txt');
    await refused(writer.move(room, 'big.bin', 'disk/big.bin'), 'disk-full');
    assert.equal(lstatSync(path.join(folder, 'big.bin')).size, 4_000_000);
    await refused(writer.save(room, 'disk/a.txt', save('y'.repeat(4_000_000), 'small')), 'disk-full');
    await refused(writer.save(room, 'disk/new.txt', save('y'.repeat(4_000_000), null)), 'disk-full');
    await refused(writer.upload(room, 'disk/up.bin', Readable.from([Buffer.alloc(4_000_000)]), {}), 'disk-full');
    linkSync(path.join(folder, 'disk/a.txt'), path.join(folder, 'disk/b.txt'));
    await refused(writer.save(room, 'disk/a.txt', save('y'.repeat(4_000_000), 'small')), 'disk-full');
    assert.deepEqual([has('disk/a.txt'), inDisk()], ['small', ['a.txt', 'b.txt', 'd']]);
  } finally {
    execFileSync('hdiutil', ['detach', path.join(folder, 'disk'), '-force'], { stdio: 'pipe' });
  }
});
