import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { openWorld } from '../../chats/tests/world.ts';
import { commit, hook, newFolder, read, sh } from '../../git/tests/repositories.ts';
import { makeWorktree } from '../../git/worktree.ts';
import { hub, view, withPull } from './hub.ts';

test('what is checked out for a request starts nothing: a hook of the person would run the script that came with it', async () => {
  const { folder, server } = withPull();
  sh(folder, 'fetch', '-q', 'origin');
  sh(folder, 'checkout', '-q', '-b', 'theirs', 'origin/work');
  const head = commit(folder, 'And a script', { 'after.sh': 'echo theirs >> "$(git rev-parse --git-common-dir)/ran"\n' });
  sh(server, 'fetch', '-q', folder, `${head}:refs/pull/7/head`, '--force');
  sh(folder, 'checkout', '-q', 'main');
  hook(folder, 'post-checkout', 'sh ./after.sh');
  const ran = () => (existsSync(path.join(folder, '.git/ran')) ? read(folder, '.git/ran') : '');

  await makeWorktree({ project: folder, home: newFolder('home'), title: 'x', base: head, isForeign: true });
  assert.equal(ran(), '');
  await makeWorktree({ project: folder, home: newFolder('home'), title: 'y', base: head });
  assert.equal(ran(), 'theirs\n', 'as it would without that word');
});

test('a chat begins at a pull request in a folder of its own, and another one works in a folder that is there', async (t) => {
  const w = await openWorld(t, {});
  const { folder, head } = withPull();
  w.store.projects.add({ id: 'q', name: 'Q', path: folder, missing: false });
  hub({ 'pr view 7': view });

  const chatId = await w.begin('Look at it', { projectId: 'q', ownFolder: true, from: 'refs/pull/7/head' });
  const { folder: its, branch, cutFrom } = w.chat(chatId);
  assert.deepEqual([sh(its, 'rev-parse', 'HEAD'), read(its, 'a.txt'), cutFrom], [head, 'one\nTWO\nthree\n', null]);
  assert.equal(sh(its, 'rev-parse', '--abbrev-ref', `${branch}@{upstream}`), 'origin/work');

  const other = await w.begin('And here', { projectId: 'q', ownFolder: true, folder: its });
  assert.deepEqual([w.chat(other).folder, w.chat(other).branch], [its, branch]);
  await assert.rejects(w.begin('Nowhere', { projectId: 'q', ownFolder: true, folder: '/tmp' }), { code: 'cannot' });
  hub({});
  await assert.rejects(w.begin('No answer', { projectId: 'q', ownFolder: true, from: 'refs/pull/8/head' }), { code: 'cannot' });
});
