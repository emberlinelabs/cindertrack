import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { openHouse } from '../../tests/house.ts';
import { commit, newRepository, put, read, sh } from './repositories.ts';

const house = await openHouse();
after(() => house.close());
const { token } = await house.pair();
let projects = 0;

/** A chat in a folder of its own, on a branch that was cut from `develop`, which is not the repository's first. */
function cut() {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  sh(folder, 'branch', 'develop');
  const tree = path.join(folder, '../tree');
  sh(folder, 'worktree', 'add', '-q', '-b', 'goal/x', tree, 'develop');
  const id = `b${++projects}`;
  house.store.projects.add({ id, name: id, path: folder, missing: false });
  house.addChat(`${id}-c`, { projectId: id, folder: tree });
  house.store.chats.change(`${id}-c`, { branch: 'goal/x', cutFrom: 'develop' });
  const address = (name: string) => `/api/projects/${id}/git/${name}?${new URLSearchParams({ folder: tree })}`;
  return {
    folder, tree,
    /** Work on `develop` meanwhile. */
    meanwhile(files: Record<string, string>) {
      sh(folder, 'checkout', '-q', 'develop');
      commit(folder, 'meanwhile', files);
      sh(folder, 'checkout', '-q', 'main');
    },
    changes: async () => (await house.ask(address('changes'), { token })).body,
    bring: async (body: object = {}) => (await house.ask(address('bring-in'), { method: 'POST', token, body: { ref: 'refs/heads/develop', ...body } })).body,
  };
}

test('a branch is behind the one it was cut from, not behind the first of the repository, and catches up', async () => {
  const { tree, meanwhile, changes, bring } = cut();
  assert.deepEqual([(await changes()).defaultBase, (await changes()).behindBase], ['refs/heads/develop', 0]);
  meanwhile({ 'b.txt': 'two\n' });
  assert.equal((await changes()).behindBase, 1);
  assert.deepEqual(await bring(), { state: 'done' });
  assert.deepEqual([(await changes()).behindBase, read(tree, 'b.txt')], [0, 'two\n']);
});

test('changes in the way are named, and are put aside only when the person says so; a conflict waits in the folder', async () => {
  const { tree, meanwhile, changes, bring } = cut();
  meanwhile({ 'b.txt': 'two\n' });
  put(tree, 'a.txt', 'mine\n');
  put(tree, 'b.txt', 'one\nmine\n');
  const { error } = await bring();
  assert.deepEqual([error.stuck.kind, error.stuck.files], ['dirty', ['b.txt']]);
  assert.equal(read(tree, 'b.txt'), 'one\nmine\n');
  assert.equal((await bring({ aside: true })).state, 'done');
  assert.deepEqual([read(tree, 'a.txt'), read(tree, 'b.txt')], ['mine\n', 'two\n']);

  sh(tree, 'checkout', '-q', '--', 'a.txt');
  commit(tree, 'mine', { 'b.txt': 'here\n' });
  meanwhile({ 'b.txt': 'there\n' });
  assert.deepEqual(await bring(), { state: 'half', files: ['b.txt'] });
  assert.equal((await changes()).busy, 'merge');
});

test('without a chat that knows better, and where its branch is gone, it is the repository\'s first', async () => {
  const { folder, changes } = cut();
  sh(folder, 'branch', '-D', 'develop');
  assert.equal((await changes()).defaultBase, 'refs/heads/main');
});
