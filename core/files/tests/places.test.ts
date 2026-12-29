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

test('what an agent saved in the folder its chat was given can be read and never written, also where the project holds our data', async (t) => {
  const { places, folder, top, home, theirs, put } = openProject(t);
  theirs.push('mine');
  put('home/files/mine/cover.png', 'png');
  put('home/files/mine/repo/.git/config', '');
  put('home/files/other/cover.png', 'png');
  put('home/files/loose.png', 'png');
  put('home/people/ann/data/files/mine/cover.png', 'png');
  put('home/run/r/agent/own/servers.json', 'token');
  put('home/door.json', 'secret');
  const cover = path.join(home, 'files/mine/cover.png');
  symlinkSync(path.join(home, 'door.json'), path.join(home, 'files/mine/way-in.png'));
  symlinkSync(path.join(home, 'files/other'), path.join(home, 'files/mine/beside'));
  symlinkSync(path.join(top, 'secret.txt'), path.join(home, 'files/mine/key.png'));
  for (const room of [await places.room(folder), await places.room(top)]) {
    const place = await places.at(room, cover);
    assert.deepEqual([place.outside, place.path], [true, cover]);
    const { handle } = await places.open(place);
    await handle.close();
    await refused(places.slot(room, cover), 'outside');
    await refused(places.slot(room, path.join(home, 'files/mine/new.png')), 'outside');
    await refused(places.at(room, path.join(home, 'files/mine/none.png')), 'gone');
    for (const shut of ['files/mine/repo/.git/config', 'files/mine/way-in.png', 'files/mine/../../door.json', 'files/mine/beside/cover.png', 'files/other/cover.png', 'files/other/none.png', 'files/loose.png', 'files', 'people/ann/data/files/mine/cover.png', 'run/r/agent/own/servers.json', 'none'])
      await refused(places.at(room, path.join(home, shut)), 'closed', shut);
  }
  await refused(places.at(await places.room(folder), path.join(home, 'files/mine/key.png')), 'outside');
});

test('a refusal says whether it is version control or our own data, and what to do', async (t) => {
  const { places, top } = openProject(t, { '.git/config': '' });
  const room = await places.room(top);
  await assert.rejects(places.at(room, 'app/.git/config'), { message: 'app/.git/config belongs to version control and is not opened here. You can look at it in a terminal.' });
  await assert.rejects(places.at(room, 'home/door.json'), { message: 'home/door.json belongs to CinderTrack itself and is not opened here. If an agent made it for you, ask for a copy in the project.' });
});

test('a folder of a chat that is swapped for a link opens nothing', async (t) => {
  const { places, folder, top, home, theirs, put } = openProject(t);
  theirs.push('mine');
  put('home/files/mine/a.txt', 'mine');
  put('else/a.txt', 'secret');
  const place = await places.at(await places.room(folder), path.join(home, 'files/mine/a.txt'));
  renameSync(path.join(home, 'files/mine'), path.join(top, 'was'));
  symlinkSync(path.join(top, 'else'), path.join(home, 'files/mine'));
  await refused(places.open(place), 'moved');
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

test('"~" is the home folder of the person, by the same rules as its whole path, unless the project has that very file', async (t) => {
  const { places, folder, top, others, put } = openProject(t, { 'src/a.ts': '' });
  const name = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const before = process.env[name];
  t.after(() => void (before === undefined ? delete process.env[name] : (process.env[name] = before)));
  process.env[name] = top;
  put('other/a.png', '');
  others.push(path.join(top, 'other'));
  const room = await places.room(folder);
  assert.equal((await places.at(room, '~/other/a.png')).path, path.join(top, 'other/a.png'));
  assert.equal((await places.at(room, '~/app/src/a.ts')).path, 'src/a.ts');
  await refused(places.at(room, '~/other/none.png'), 'gone');
  await refused(places.at(room, '~/secret.txt'), 'outside');
  await refused(places.at(room, '~/home/x'), 'closed');
  put('app/~/other/b.png', '');
  assert.equal((await places.at(room, '~/other/a.png')).path, path.join(top, 'other/a.png'), 'a folder that is called so by mistake hides nothing');
  put('app/~/other/a.png', '');
  assert.equal((await places.at(room, '~/other/a.png')).path, '~/other/a.png');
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
