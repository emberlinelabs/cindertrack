import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, test, type TestContext } from 'node:test';
import { openHouse, until, type House } from '../../tests/house.ts';
import { createLooks } from '../looks.ts';
import { createWatch } from '../watch.ts';
import { git, openProject } from './help.ts';

function looking(t: TestContext, files: Record<string, string>) {
  const project = openProject(t, files);
  mkdirSync(path.join(project.top, 'other'));
  const watch = createWatch({ quiet: 20, longest: 200, every: 50 });
  const rooms = { placesOf: () => project.places, of: async (id: string) => project.places.room(id === 'p' ? project.folder : path.join(project.top, 'other')) };
  const looks = createLooks(rooms, watch);
  t.after(looks.close);
  const told: string[][] = [];
  const page = {};
  return {
    ...project, watch, looks, told, page,
    look: (paths: string[], projectId = 'p') => looks.look(page, { projectId, paths }, (seen) => void told.push(seen)),
    at: (name: string) => path.join(project.folder, name),
    has: (name: string) => told.some((paths) => paths.includes(name)),
  };
}

test('what is looked at is told of by the name it was asked by; the next list takes the place of this one', async (t) => {
  const { look, watch, at, has, told } = looking(t, { 'src/a.ts': 'x', 'docs/b.md': 'x' });
  await look(['src', 'src/a.ts', 'docs']);
  assert.equal(watch.count(), 2);
  appendFileSync(at('src/a.ts'), 'more');
  await until(() => has('src/a.ts'));
  await look(['docs']);
  assert.equal(watch.count(), 1);
  told.length = 0;
  appendFileSync(at('src/a.ts'), 'and more');
  writeFileSync(at('docs/new.md'), '');
  await until(() => has('docs'));
  assert.ok(!has('src/a.ts'));
});

test('a file that is gone is still looked at and told of when it is back; what may not be seen is left out', async (t) => {
  const { look, at, has, told, watch } = looking(t, { 'd/a': 'x' });
  await look(['d/a', 'd/later', '../secret.txt', 'no/such/way']);
  assert.equal(watch.count(), 1);
  rmSync(at('d/a'));
  await until(() => has('d/a'));
  told.length = 0;
  writeFileSync(at('d/a'), 'back');
  writeFileSync(at('d/later'), 'new');
  await until(() => has('d/a') && has('d/later'));
});

test('a list that comes while the one before is still being looked up wins; a page that left is not told', async (t) => {
  const { look, looks, page, watch, put, has } = looking(t, { 'a/x': '', 'b/x': '' });
  await Promise.all([look(['a']), look(['b']), look(['later'], 'other')]);
  assert.equal(watch.count(), 1);
  put('other/later');
  await until(() => has('later'));
  const late = look(['a', 'b']);
  looks.leave(page);
  await late;
  assert.equal(watch.count(), 0);
});

const houses: House[] = [];
afterEach(() => houses.splice(0).forEach((house) => house.close()));

test('over the line: a page says what it looks at and hears when that changed, in the folder of its chat', async () => {
  const house = await openHouse();
  houses.push(house);
  const own = path.join(house.folder, 'own');
  mkdirSync(own);
  writeFileSync(path.join(own, 'a.ts'), '1');
  house.addChat('c', { folder: own });
  const reader = house.connect((await house.pair()).token, 'c');
  await until(() => reader.of('lists').length > 0);
  reader.send({ type: 'look', projectId: 'p', chatId: 'c', paths: ['', 'a.ts'] });
  // The core does not say when it has begun to watch, so the file goes on changing until it is told of.
  let n = 0;
  await until(() => {
    if (n++ % 500 === 0) appendFileSync(path.join(own, 'a.ts'), 'x');
    return reader.of('files-changed').some(({ projectId, paths }) => projectId === 'p' && paths.includes('a.ts'));
  }, 'the change');
  reader.send({ type: 'look', projectId: 'none', paths: ['a'] });
  reader.send({ type: 'do', id: 'after', action: { type: 'stop', chatId: 'c' } });
  await until(() => reader.of('did').length > 0, 'the line lives on after a project that is not there');
});

test('one page commits, and the other that shows the changes is told; so it is when a file changes by itself', async () => {
  const house = await openHouse();
  houses.push(house);
  const own = path.join(house.folder, 'own');
  mkdirSync(path.join(own, 'deep/er'), { recursive: true });
  writeFileSync(path.join(own, 'deep/er/a.ts'), '1');
  git(own, 'init', '-qb', 'main');
  git(own, 'config', 'user.name', 'T');
  git(own, 'config', 'user.email', 't@example.com');
  house.store.projects.add({ id: 'q', name: 'Q', path: own, missing: false });
  const { token } = await house.pair();
  const reader = house.connect(token, 'c');
  await until(() => reader.of('lists').length > 0);
  reader.send({ type: 'look', projectId: 'q', paths: ['.git'] });
  const told = () => reader.of('files-changed').filter(({ paths }) => paths.includes('.git')).length;
  let next = 0;
  await until(() => {
    // Seldom: it is told once the folder is calm.
    if (performance.now() >= next) {
      appendFileSync(path.join(own, 'deep/er/a.ts'), 'x');
      next = performance.now() + 2000;
    }
    return told() > 0;
  }, 'a file that changes');
  const before = told();
  const commit = await house.ask('/api/projects/q/git/commit', { method: 'POST', token, body: { branch: 'main', message: 'One', files: ['deep/er/a.ts'] } });
  assert.equal(commit.status, 200, JSON.stringify(commit.body));
  await until(() => told() > before, 'the commit');
});
