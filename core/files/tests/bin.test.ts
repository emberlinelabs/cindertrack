import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createBin } from '../bin.ts';
import { createWriter } from '../write.ts';
import { openProject, refused } from './help.ts';

const day = 24 * 60 * 60 * 1000;

async function binned(t: TestContext, files: Record<string, string>, system = async (_: string) => false) {
  const project = openProject(t, files);
  let now = 1000 * day;
  const make = () => createBin({ places: project.places, writer: createWriter(project.places), folder: path.join(project.home, 'bin'), system, now: () => now });
  return { ...project, room: await project.places.room(project.folder), bin: make(), make, later: (days: number) => void (now += days * day) };
}

test('what is deleted lies 30 days in our bin and comes back to its place, also when its folder is gone', async (t) => {
  const { bin, make, room, folder, later } = await binned(t, { 'src/a.ts': 'a', 'src/b.ts': 'b' });
  const { where, id } = await bin.put(room, 'src/a.ts');
  later(0.01);
  await bin.put(room, 'src');
  assert.deepEqual([where, existsSync(path.join(folder, 'src'))], ['ours', false]);
  assert.deepEqual((await bin.list(room)).map((one) => one.path), ['src', 'src/a.ts'], 'the last one first');
  assert.equal((await make().restore(room, id!)).path, 'src/a.ts');
  assert.equal(readFileSync(path.join(folder, 'src/a.ts'), 'utf8'), 'a');
  const [left] = await bin.list(room);
  await refused(bin.restore(room, left!.id), 'exists');
  assert.equal((await bin.restore(room, left!.id, 'both')).path, 'src 2');
  assert.deepEqual(await bin.list(room), []);
  await refused(bin.restore(room, left!.id), 'gone');
  await refused(bin.restore(room, '../../app'), 'gone');

  await bin.put(room, 'src 2');
  later(29);
  await bin.clear();
  assert.equal((await bin.list(room)).length, 1);
  later(2);
  await bin.clear();
  assert.deepEqual([await bin.list(room), readdirSync(path.join(folder, '../home/bin'))], [[], []]);
});

test('a note that is broken costs only its own thing', async (t) => {
  const { bin, room, home } = await binned(t, { 'a.ts': 'a', 'b.ts': 'b' });
  const { id } = await bin.put(room, 'a.ts');
  await bin.put(room, 'b.ts');
  writeFileSync(path.join(home, 'bin', id!, 'note.json'), '{ "room": ');
  assert.deepEqual((await bin.list(room)).map((one) => one.path), ['b.ts']);
  await refused(bin.restore(room, id!), 'gone');
});

test("the system's bin comes first; a link goes as itself, and never what it leads to", async (t) => {
  const taken: string[] = [];
  const { bin, room, folder, top } = await binned(t, { 'a.ts': 'a', d: 'd' }, async (real) => {
    taken.push(real);
    if (real.endsWith('d')) return true;
    renameSync(real, path.join(top, 'trash'));
    return true;
  });
  symlinkSync('../secret.txt', path.join(folder, 'link'));
  assert.deepEqual(await bin.put(room, 'a.ts'), { where: 'system', id: null });
  assert.equal((await bin.put(room, 'd')).where, 'ours', 'it only said that it took it');
  const { where, id } = await bin.put(room, 'link');
  assert.deepEqual([where, taken.map((real) => path.basename(real)), existsSync(path.join(top, 'secret.txt'))], ['ours', ['a.ts', 'd'], true]);
  await bin.restore(room, id!);
  assert.equal(readlinkSync(path.join(folder, 'link')), '../secret.txt');
});

test('the project, version control and what lies outside are never deleted', async (t) => {
  const { bin, room, folder, top } = await binned(t, { '.git/x': '' });
  symlinkSync(top, path.join(folder, 'up'));
  for (const [name, code] of [['', 'whole-project'], ['.git', 'closed'], ['../secret.txt', 'outside'], ['up/secret.txt', 'outside'], ['none', 'gone']] as const) await refused(bin.put(room, name), code, name);
});
