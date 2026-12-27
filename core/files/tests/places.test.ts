import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmodSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { accented, openProject, refused } from './help.ts';

test('only what really lies inside the project is found, however it is spelled', async (t) => {
  const { places, folder, top, put } = openProject(t, { 'src/a.ts': 'a', '..odd/b': 'b' });
  put('app-two/x', 'x');
  symlinkSync(top, path.join(folder, 'up'));
  symlinkSync(path.join(top, 'secret.txt'), path.join(folder, 'out.txt'));
  symlinkSync('src', path.join(folder, 'in'));
  symlinkSync('loop', path.join(folder, 'loop'));
  const room = await places.room(folder);
  for (const asked of ['src/a.ts', './src//a.ts', 'src/../src/a.ts', 'in/a.ts', path.join(folder, 'src/a.ts'), 'up/app/src/a.ts'])
    assert.equal((await places.at(room, asked)).path, 'src/a.ts', asked);
  assert.equal((await places.at(room, '..odd/b')).path, '..odd/b');
  assert.equal((await places.at(room, '')).path, '');
  for (const asked of ['..', '../secret.txt', 'src/../../secret.txt', '/etc/passwd', path.join(top, 'app-two/x'), 'out.txt', 'up', 'up/secret.txt', 'up/none', '../none'])
    await refused(places.at(room, asked), 'outside', asked);
  await refused(places.at(room, 'none'), 'gone');
  await refused(places.at(room, 'loop'), 'gone');
  await refused(places.at(room, 'src/a.ts/x'), 'gone');
  await refused(places.at(room, 'a\0b'), 'bad-name');
  await refused(places.room(path.join(top, 'none')), 'gone');
});

test('the folders of version control and our own data are closed, also by another name', async (t) => {
  const { places, folder, top, home } = openProject(t, { '.git/config': '', 'sub/.hg/x': '', '.github/a.yml': '' });
  symlinkSync('.git', path.join(folder, 'inner'));
  const room = await places.room(folder);
  for (const asked of ['.git', '.git/config', 'sub/.hg/x', 'inner/config', 'inner']) await refused(places.at(room, asked), 'closed', asked);
  for (const asked of ['.git', '.GIT', '.git/hooks', 'sub/.svn']) await refused(places.slot(room, asked), 'closed', asked);
  assert.equal((await places.at(room, '.github/a.yml')).path, '.github/a.yml');
  writeFileSync(path.join(home, 'door.json'), '');
  const whole = await places.room(top);
  await refused(places.at(whole, 'home/door.json'), 'closed');
  await refused(places.slot(whole, 'home'), 'closed');
});

test("a chat's own folder lies in our data and is open to it, with nothing beside it", async (t) => {
  const { places, home, put } = openProject(t);
  put('home/worktrees/shop-fox/src/a.ts', 'a');
  put('home/worktrees/shop-owl/b.ts', 'b');
  writeFileSync(path.join(home, 'door.json'), '');
  const room = await places.room(path.join(home, 'worktrees/shop-fox'));
  assert.equal((await places.at(room, 'src/a.ts')).path, 'src/a.ts');
  assert.equal((await places.slot(room, 'src/new.ts')).path, 'src/new.ts');
  for (const asked of ['../../door.json', '../shop-owl/b.ts']) await assert.rejects(places.at(room, asked), asked);
  const all = await places.room(path.join(home, 'worktrees'));
  await refused(places.at(all, 'shop-fox/src/a.ts'), 'closed');
  // One without a project has its folder there too.
  put('home/loose/chat/c.ts', 'c');
  const loose = await places.room(path.join(home, 'loose/chat'));
  assert.equal((await places.at(loose, 'c.ts')).path, 'c.ts');
  await assert.rejects(places.at(loose, '../../door.json'));
});

test('temporary files and other projects can be read and never written', async (t) => {
  const { places, folder, top, others, put } = openProject(t);
  put('tmp/run.log', 'log');
  put('other/a.ts', 'a');
  put('other/.git/config', '');
  others.push(path.join(top, 'other'));
  const room = await places.room(folder);
  assert.equal((await places.at(room, path.join(top, 'tmp/run.log'))).outside, true);
  const other = await places.at(room, '../other/a.ts');
  assert.deepEqual([other.outside, other.path], [true, path.join(top, 'other/a.ts')]);
  await refused(places.at(room, '../other/.git/config'), 'closed');
  await refused(places.slot(room, '../other/a.ts'), 'outside');
  await refused(places.slot(room, '../other/new.ts'), 'outside');
});

test('a slot is the thing itself, not what a link leads to, and may be empty', async (t) => {
  const { places, folder, top } = openProject(t, { 'src/a.ts': '' });
  symlinkSync(path.join(top, 'secret.txt'), path.join(folder, 'out.txt'));
  symlinkSync(top, path.join(folder, 'up'));
  const room = await places.room(folder);
  assert.equal((await places.slot(room, 'out.txt')).real, path.join(folder, 'out.txt'));
  assert.equal((await places.slot(room, 'src/new.ts')).path, 'src/new.ts');
  await refused(places.slot(room, 'up/new.ts'), 'outside');
  await refused(places.slot(room, 'none/new.ts'), 'gone');
  for (const asked of ['', '.', 'src/..', folder]) await refused(places.slot(room, asked), 'whole-project', asked);
});

test('two spellings that the disk takes for one file are one place', { skip: !existsSync(import.meta.filename.toUpperCase()) && 'this disk tells them apart' }, async (t) => {
  const { places, folder } = openProject(t, { [`Docs/${accented.normalize('NFD')}`]: 'x' });
  const [onDisk] = readdirSync(path.join(folder, 'Docs'));
  const room = await places.room(folder);
  let same = 0;
  for (const asked of [`Docs/${accented}`, `Docs/${accented.normalize('NFD')}`, `docs/${accented.toUpperCase()}`]) {
    for (const found of [places.at(room, asked), places.slot(room, asked)]) {
      // A disk that tells them apart has only the one that was written.
      const place = await found.catch(() => null);
      if (place && place.path !== asked) same++;
      if (place && place.real !== path.join(folder, asked)) assert.equal(place.path, `Docs/${onDisk}`);
    }
  }
  if (process.platform === 'darwin') assert.ok(same >= 4, 'this disk knows them as one');
});

test('a link put in between the look and the opening opens nothing', async (t) => {
  const { places, folder, top, put } = openProject(t, { 'src/a.txt': 'mine', 'b.txt': 'mine' });
  put('else/a.txt', 'secret');
  const room = await places.room(folder);
  const [inFolder, file] = [await places.at(room, 'src/a.txt'), await places.at(room, 'b.txt')];
  const { handle } = await places.open(inFolder);
  assert.equal(await handle.readFile('utf8'), 'mine');
  await handle.close();
  renameSync(path.join(folder, 'src'), path.join(top, 'was'));
  symlinkSync(path.join(top, 'else'), path.join(folder, 'src'));
  await refused(places.open(inFolder), 'moved');
  await refused(places.still(inFolder, async () => 1), 'moved');
  rmSync(file.real);
  symlinkSync(path.join(top, 'secret.txt'), file.real);
  await refused(places.open(file), 'moved');
});

test('a folder that is swapped all the time never lets a foreign text through', async (t) => {
  const { places, folder, top, put } = openProject(t, { 'src/a.txt': 'mine' });
  put('else/a.txt', 'secret');
  symlinkSync(path.join(top, 'else'), path.join(folder, 'bad'));
  const room = await places.room(folder);
  const [src, good, bad] = ['src', 'good', 'bad'].map((name) => path.join(folder, name)) as [string, string, string];
  let over = false;
  const swapping = (async () => {
    while (!over) {
      renameSync(src, good);
      renameSync(bad, src);
      await new Promise((resolve) => setImmediate(resolve));
      renameSync(src, bad);
      renameSync(good, src);
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  for (let n = 0; n < 500; n++) {
    try {
      const { handle } = await places.open(await places.at(room, 'src/a.txt'));
      const text = await handle.readFile('utf8');
      await handle.close();
      assert.equal(text, 'mine');
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
    }
  }
  over = true;
  await swapping;
});

test('a pipe is not opened, and what may not be read says so', { skip: process.platform === 'win32' }, async (t) => {
  const { places, folder } = openProject(t, { 'shut.txt': 'x' });
  execFileSync('mkfifo', [path.join(folder, 'pipe')]);
  chmodSync(path.join(folder, 'shut.txt'), 0);
  mkdirSync(path.join(folder, 'd'));
  const room = await places.room(folder);
  await refused(places.open(await places.at(room, 'pipe')), 'not-a-file');
  await refused(places.open(await places.at(room, 'd')), 'not-a-file');
  if (process.getuid!() !== 0) await refused(places.open(await places.at(room, 'shut.txt')), 'no-permission');
});

test('a second name of the same file is not mistaken for a swap', async (t) => {
  const { places, folder } = openProject(t, { 'a.txt': 'x' });
  linkSync(path.join(folder, 'a.txt'), path.join(folder, 'b.txt'));
  const room = await places.room(folder);
  const { handle } = await places.open(await places.at(room, 'b.txt'));
  await handle.close();
});
