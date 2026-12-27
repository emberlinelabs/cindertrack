import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bestOf, createNames, indexOf, pointAt } from '../find.ts';
import { accented, git, openProject, refused } from './help.ts';

const find = async (names: string[], asked: string) => bestOf(await indexOf(names), asked).map((hit) => hit.path);

test('parts of names and folders in any order, best first, without regard to case or accents', async () => {
  const names = ['server/git/status.ts', 'src/digit-service/x.ts', 'server/files/list.ts', 'src/FileList.tsx', 'docs/file-list.md', 'src/profile/listing.ts', 'docs/Đọc trước.md', `docs/${accented.normalize('NFD')}`];
  assert.equal((await find(names, 'git serv'))[0], 'server/git');
  assert.ok((await find(names, 'git serv')).slice(0, 3).includes('server/git/status.ts'));
  assert.ok((await find(names, 'serv git')).includes('server/git/status.ts'));
  assert.deepEqual((await find(names, 'fl')).slice(0, 2).sort(), ['docs/file-list.md', 'src/FileList.tsx'], 'starts of words');
  assert.equal((await find(names, 'list'))[0], 'server/files/list.ts', 'the whole name before a part of one');
  assert.equal((await find(names, 'files/li'))[0], 'server/files/list.ts');
  assert.deepEqual(await find(names, 'doc truoc'), ['docs/Đọc trước.md']);
  for (const form of ['NFC', 'NFD'] as const) assert.equal((await find(names, 'dễ đọc'.normalize(form)))[0], `docs/${accented.normalize('NFD')}`);
  assert.deepEqual(await find(names, 'zzz'), []);
  assert.deepEqual(await find(names, '  '), []);
});

test('folders are found too, and a file name counts more than a folder', async () => {
  const hits = bestOf(await indexOf(['core/files/list.ts', 'web/files.ts']), 'files');
  assert.deepEqual(hits.map(({ path: name, kind }) => [name, kind]), [['web/files.ts', 'file'], ['core/files', 'folder'], ['core/files/list.ts', 'file']]);
});

test('the letters that were found are marked where they stand in the name as it is on the disk', async () => {
  const marked = async (name: string, asked: string) => {
    const [hit] = bestOf(await indexOf([name]), asked);
    return hit!.marks.map(([from, to]) => name.slice(from, to).normalize('NFC'));
  };
  assert.deepEqual(await marked('src/FileList.tsx', 'fl'), ['F', 'L']);
  assert.deepEqual(await marked('server/git/status.ts', 'git serv'), ['serv', 'git']);
  for (const form of ['NFC', 'NFD'] as const) assert.deepEqual(await marked(accented.normalize(form), 'doc'), ['đọc']);
});

test('of 200,000 names the best are given, few and in order; how long it takes is only told', async (t) => {
  const parts = ['server', 'client', 'components', 'Settings', 'git', 'panel', 'useThing', 'index', 'tests', 'helpers', 'adapter', 'view'];
  const names = Array.from({ length: 200_000 }, (_, n) => `${parts[n % 12]}/${parts[(n * 7) % 11]}/${parts[(n * 5) % 7]}${n % 977}/${parts[(n * 3) % 10]}-${n}.ts`);
  const index = await indexOf(names);
  for (const asked of ['e', 'server git', 'settin 1999', 'cmpidx', 'zzzz', 'aeiou', 's t']) {
    const began = performance.now();
    const hits = bestOf(index, asked);
    t.diagnostic(`"${asked}" ${(performance.now() - began).toFixed(1)} ms`);
    assert.ok(hits.length < 500, `"${asked}" gives ${hits.length}`);
    assert.equal(hits.length === 0, asked === 'zzzz', `"${asked}" gives ${hits.length}`);
  }
});

test('with Git: what it keeps and what is new, not what it ignores, also of a repository within', async (t) => {
  const odd = ['new\nline', 'qu"ote', accented];
  const { places, folder } = openProject(t, { '.gitignore': 'out\n', 'out/x': '', 'a.ts': '', 'new.ts': '', 'inner/b.ts': '', 'kept/c.ts': '', ...Object.fromEntries(odd.map((name) => [name, ''])) });
  git(folder, 'init', '-q');
  git(folder, 'add', 'a.ts', '.gitignore');
  git(path.join(folder, 'inner'), 'init', '-q');
  const found = await createNames().of(await places.room(folder));
  assert.equal(found.complete, true);
  assert.deepEqual(found.paths.map((name) => name.normalize('NFC')).sort(), ['.gitignore', 'a.ts', 'inner/b.ts', 'kept/c.ts', 'new.ts', ...odd].sort());
});

test('without Git: a walk that passes well-known folders by, follows no link and ends at its limit', async (t) => {
  const { places, folder } = openProject(t, { 'a/b/c': '', 'node_modules/x': '', '.git/x': '', d: '' });
  symlinkSync('..', path.join(folder, 'a/up'));
  const room = await places.room(folder);
  const all = await createNames().of(room);
  assert.deepEqual([all.paths.sort(), all.complete], [['a/b/c', 'a/up', 'd'], true]);
  const some = await createNames({ most: 2 }).of(room);
  assert.deepEqual([some.paths.length, some.complete], [2, false]);
});

test('the list is kept for a short while and then made anew', async (t) => {
  const { places, folder, put } = openProject(t, { a: '' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const names = createNames();
  const room = await places.room(folder);
  assert.deepEqual((await names.of(room)).paths, ['a']);
  put('app/b');
  assert.deepEqual((await names.of(room)).paths, ['a']);
  t.mock.timers.tick(60_000);
  assert.deepEqual((await names.of(room)).paths.sort(), ['a', 'b']);
});

test('a place named in a chat: with its line, relative, with backslashes, a folder, and never outside', async (t) => {
  const { places, folder } = openProject(t, { 'src/a.ts': '', 'odd:12': '', 'docs/x': '' });
  const room = await places.room(folder);
  const point = async (text: string) => {
    const { path: name, kind, line, column } = await pointAt(places, room, text);
    return [name, kind, line, column];
  };
  for (const [text, line, column] of [['src/a.ts', null, null], ['./src/a.ts:12', 12, null], ['src\\a.ts:12:5', 12, 5], ['src/a.ts#L7', 7, null], ['src/a.ts#L7-L9', 7, null], ['src/a.ts:3-9', 3, null], [`${folder}/src/a.ts:1`, 1, null]] as const)
    assert.deepEqual(await point(text), ['src/a.ts', 'file', line, column], text);
  assert.deepEqual(await point('odd:12'), ['odd:12', 'file', null, null]);
  assert.deepEqual(await point('docs/'), ['docs', 'folder', null, null]);
  await refused(point('none.ts:3'), 'gone');
  await refused(point('../secret.txt:1'), 'outside');
});
