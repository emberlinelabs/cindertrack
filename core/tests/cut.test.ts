import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { options } from '../chats/tests/world.ts';
import { cutsOn } from '../cut.ts';
import { commit, newFolder, newRepository, put, sh } from '../git/tests/repositories.ts';
import { makeWorktree } from '../git/worktree.ts';
import { openStore } from '../store/open.ts';

test('of the folders a killed core has cut, only one that nobody knows and nobody has worked in goes', async (t) => {
  const [home, project] = [newFolder('home'), newRepository()];
  const store = openStore(path.join(home, 'cindertrack.db'));
  t.after(() => store.close());
  const before = cutsOn(store);
  const cut = async (title: string) => (await makeWorktree({ project, home, title, base: null, noted: (name, base) => before.note({ name, project, base }) })).folder;
  const [untouched, open, committed, ofChat] = [await cut('untouched'), await cut('open'), await cut('committed'), await cut('of a chat')];
  put(open, 'new.txt', 'mine\n');
  commit(committed, 'work', { 'a.txt': 'two\n' });
  // The project goes on meanwhile.
  commit(project, 'later', { 'b.txt': 'b\n' });
  store.projects.add({ id: 'p', name: 'P', path: project, missing: false });
  store.chats.add({ id: 'c', projectId: 'p', title: 'C', adapter: 'scripted', folder: ofChat, createdAt: 1, options });

  const next = cutsOn(store);
  next.note({ name: 'of-this-core-abcd', project, base: 'x' });
  await next.clearOld();
  assert.deepEqual([untouched, open, committed, ofChat].map((folder) => existsSync(folder)), [false, true, true, true]);
  assert.equal(sh(project, 'branch', '--list', 'goal/untouched-*'), '');
  assert.deepEqual((store.settings.get('all', 'cut') as { name: string }[]).map(({ name }) => name), ['of-this-core-abcd']);
});
