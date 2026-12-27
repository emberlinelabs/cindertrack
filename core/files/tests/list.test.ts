import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { detailsOf, firstOf, listFolder } from '../list.ts';
import { accented, openProject, refused } from './help.ts';

const names = (folder: { entries: { name: string }[] }) => folder.entries.map(({ name }) => name);

test('folders first, then files, by name as people sort them; version control and our own unfinished files are not shown', async (t) => {
  const { places, folder } = openProject(t, { a10: '', a2: '', Zebra: '', an: '', án: '', b: '', 'zoo/x': '', 'Alpha/x': '', '.git/x': '', '.cindertrack-abc': '' });
  const room = await places.room(folder);
  const list = await listFolder(places, await places.at(room, ''));
  assert.deepEqual(names(list).map((name) => name.normalize('NFC')), ['Alpha', 'zoo', 'a2', 'a10', 'an', 'án', 'b', 'Zebra']);
  assert.deepEqual([list.count, list.entries[0]!.kind, list.entries[2]!.kind], [8, 'folder', 'file']);
  assert.deepEqual((await listFolder(places, await places.at(room, 'zoo'))).entries[0]!.path, 'zoo/x');
  await refused(listFolder(places, await places.at(room, 'b')), 'not-a-folder');
});

test('what Git ignores is marked, also inside an ignored folder; a file that is kept in Git is not', async (t) => {
  const odd = ['new\nline.log', 'quote".log', ':(top)x.log', '-n.log', accented.replace('.md', '.log')];
  const { places, folder, git } = openProject(t, { '.gitignore': `*.log\n/out/\n${accented}\n`, 'kept.log': '', 'a.ts': '', 'out/b.ts': '', [accented.normalize('NFD')]: '', ...Object.fromEntries(odd.map((name) => [name, ''])) });
  git('init', '-q');
  git('add', '-f', 'kept.log');
  const room = await places.room(folder);
  const marked = async (where: string) => (await listFolder(places, await places.at(room, where))).entries.filter(({ ignored }) => ignored).map(({ name }) => name.normalize('NFC'));
  assert.deepEqual((await marked('')).sort(), [...odd, 'out', ...(process.platform === 'darwin' ? [accented] : [])].sort());
  assert.deepEqual(await marked('out'), ['b.ts']);
});

test('without Git the well-known folders count as ignored, with all that is in them', async (t) => {
  const { places, folder } = openProject(t, { 'node_modules/x/y': '', 'src/a': '' });
  const room = await places.room(folder);
  const at = async (where: string) => (await listFolder(places, await places.at(room, where))).entries.map(({ name, ignored }) => [name, ignored]);
  assert.deepEqual(await at(''), [['node_modules', true], ['src', false]]);
  assert.deepEqual(await at('node_modules/x'), [['y', true]]);
});

test('a link says where it leads and whether that can be opened', async (t) => {
  const { places, folder, top } = openProject(t, { 'src/a': '' });
  for (const [to, name] of [['src', '1'], ['src/a', '2'], [path.join(top, 'secret.txt'), '3'], ['none', '4'], ['..', '5']] as const) symlinkSync(to, path.join(folder, name));
  const room = await places.room(folder);
  const { entries } = await listFolder(places, await places.at(room, ''));
  assert.deepEqual(
    entries.map(({ name, kind, link }) => [name, kind, link]),
    [['1', 'folder', { to: 'src', opens: true }], ['src', 'folder', null], ['2', 'file', { to: 'src/a', opens: true }],
      ['3', 'other', { to: path.join(top, 'secret.txt'), opens: false }], ['4', 'other', { to: 'none', opens: false }], ['5', 'other', { to: '..', opens: false }]],
  );
});

test('a folder of 100,000 files answers with its first part and its count, and then with more', async (t) => {
  const { places, folder } = openProject(t);
  mkdirSync(path.join(folder, 'many'));
  for (let n = 99_999; n >= 0; n--) writeFileSync(path.join(folder, 'many', `f${n}`), '');
  const many = await places.at(await places.room(folder), 'many');
  const first = await listFolder(places, many);
  assert.deepEqual([first.count, first.entries.length, first.entries[0]!.name, first.entries.at(-1)!.name], [100_000, 2000, 'f0', 'f1999']);
  const next = await listFolder(places, many, { from: 2000, most: 10 });
  assert.deepEqual(names(next), Array.from({ length: 10 }, (_, n) => `f${2000 + n}`));
});

test('the first of many are the same as after sorting all', () => {
  const many = Array.from({ length: 30_000 }, (_, n) => (n * 7919) % 30_011);
  const up = (a: number, b: number) => a - b;
  for (const count of [0, 1, 50, 2000, 40_000]) assert.deepEqual(firstOf(many, count, up), many.toSorted(up).slice(0, count));
});

test('a folder that may not be read says so', { skip: process.platform === 'win32' || process.getuid!() === 0 }, async (t) => {
  const { places, folder } = openProject(t, { 'shut/x': '' });
  chmodSync(path.join(folder, 'shut'), 0);
  await refused(listFolder(places, await places.at(await places.room(folder), 'shut')), 'no-permission');
  chmodSync(path.join(folder, 'shut'), 0o700);
});

test('details on demand: size, time, link, and how many files a folder holds', async (t) => {
  const { places, folder, top } = openProject(t, { 'src/a': 'abc', 'src/deep/b': '', 'src/.git/c': '' });
  symlinkSync(top, path.join(folder, 'up'));
  const room = await places.room(folder);
  const file = await detailsOf(places, room, 'src/a');
  assert.deepEqual([file.kind, file.size, file.link, file.files], ['file', 3, null, null]);
  assert.ok(file.changedAt > 0);
  assert.deepEqual((await detailsOf(places, room, 'src')).files, { count: 3, more: false });
  assert.deepEqual((await detailsOf(places, room, 'up')).link, { to: top, opens: false });
});
