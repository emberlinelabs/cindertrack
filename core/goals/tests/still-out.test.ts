// What of a goal is in no shared branch yet, by real repositories.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import type { Landing } from '../../../protocol/goals.ts';
import { commit, newProject, pushFromElsewhere, put, sh } from '../../git/tests/repositories.ts';
import { openStore } from '../../store/open.ts';
import { stillOut } from '../still-out.ts';
import type { GoalNow } from '../book.ts';

const options = { model: null, effort: null, permission: 'free', fast: false } as const;

/** A goal of the chat `maker` in the project's folder; `edits` is seen to write a file from there. */
function world(t: TestContext, how: Landing['how'] = 'merge-push') {
  const { folder, server } = newProject();
  const store = openStore('');
  t.after(() => store.close());
  store.projects.add({ id: 'p', name: 'P', path: folder, missing: false });
  for (const id of ['maker', 'other']) store.chats.add({ id, projectId: 'p', title: id, adapter: 'scripted', options, folder, createdAt: 0 });
  store.goals.add({
    id: 'g', projectId: 'p', leadChatId: 'maker', title: 'Faster', wish: 'Faster', state: 'ready', round: 1, question: null, capShare: null, usedShare: null,
    land: { how, into: null, after: null }, folder, branch: null, base: sh(folder, 'rev-parse', 'HEAD'), cutFrom: null, createdAt: 1, changedAt: 1, endedAt: null,
  });
  store.goalChats.add({ goalId: 'g', chatId: 'maker', round: 1, role: 'maker' });
  let seq = 0;
  const edits = (file: string, text: string, chatId = 'maker') => {
    put(folder, file, text);
    store.beginRun(chatId, `run-${chatId}`);
    const event = { type: 'act', itemId: `act-${++seq}`, act: { kind: 'change', files: [{ path: file, how: 'edit' }] }, state: 'ok' };
    store.foldEvents(chatId, 0, [{ seq, at: 10 + seq, event: event as unknown as AgentEvent }]);
  };
  const tree = (name: string) => { sh(folder, 'worktree', 'add', '-q', '-b', `feat/${name}`, `.worktrees/${name}`, 'main'); return path.join(folder, '.worktrees', name); };
  put(folder, '.git/info/exclude', '.worktrees/\n');
  const out = (left: string[] = []) => stillOut(store, store.goals.get('g') as GoalNow, left.map((one) => ({ path: one, added: 1, removed: 0 })));
  return { folder, server, store, edits, tree, out };
}

test('where nothing was changed anywhere, nothing is out', async (t) => {
  assert.deepEqual(await world(t).out(), []);
});

test('a worktree made by hand: first its files are out, then its commits, and once the server has them nothing', async (t) => {
  const w = world(t);
  const tree = w.tree('x');
  w.edits('.worktrees/x/b.txt', 'b\n');
  assert.deepEqual(await w.out(), [{ branch: 'feat/x', folder: tree, files: ['b.txt'], lacks: null }]);
  commit(tree, 'b');
  assert.deepEqual(await w.out(), [{ branch: 'feat/x', folder: tree, files: [], lacks: 'origin/main' }]);
  // Only here: this project pushes what it merges.
  sh(w.folder, 'merge', '-q', '--ff-only', 'feat/x');
  assert.deepEqual(await w.out(), [{ branch: 'feat/x', folder: tree, files: [], lacks: 'origin/main' }]);
  sh(w.folder, 'push', '-q', 'origin', 'main');
  assert.deepEqual(await w.out(), []);
});

test('pushed from the worktree while the branch here is behind: it is merged', async (t) => {
  const w = world(t);
  pushFromElsewhere(w.server, { 'c.txt': 'c\n' });
  sh(w.folder, 'fetch', '-q');
  const tree = w.tree('x');
  sh(tree, 'reset', '-q', '--hard', 'origin/main');
  w.edits('.worktrees/x/b.txt', 'b\n');
  commit(tree, 'b');
  sh(tree, 'push', '-q', 'origin', 'HEAD:main');
  assert.deepEqual(await w.out(), []);
});

test('where the project only merges, the branch here is enough', async (t) => {
  const w = world(t, 'merge');
  commit(w.tree('x'), 'b', { 'b.txt': 'b\n' });
  w.edits('.worktrees/x/b.txt', 'b\n');
  sh(w.folder, 'merge', '-q', '--ff-only', 'feat/x');
  assert.deepEqual(await w.out(), []);
});

test('the worktree of another chat, and one that is gone, are not looked at', async (t) => {
  const w = world(t);
  w.tree('theirs');
  w.edits('.worktrees/theirs/b.txt', 'b\n', 'other');
  assert.deepEqual(await w.out(), []);
  const tree = w.tree('x');
  w.edits('.worktrees/x/b.txt', 'b\n');
  sh(w.folder, 'worktree', 'remove', '--force', tree);
  assert.deepEqual(await w.out(), []);
});

test('in its own folder only what is its own counts, and commits that no server has', async (t) => {
  const w = world(t);
  put(w.folder, 'person.txt', 'mine\n');
  w.edits('a.txt', 'two\n');
  assert.deepEqual(await w.out(['a.txt']), [{ branch: 'main', folder: w.folder, files: ['a.txt'], lacks: null }]);
  sh(w.folder, 'commit', '-q', '-m', 'two', '--', 'a.txt');
  assert.deepEqual(await w.out(['a.txt']), [{ branch: 'main', folder: w.folder, files: [], lacks: 'origin/main' }]);
  sh(w.folder, 'push', '-q');
  assert.deepEqual(await w.out(['a.txt']), []);
});
