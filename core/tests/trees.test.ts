import assert from 'node:assert/strict';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { portName } from '../../protocol/git.ts';
import { openWorld } from '../chats/tests/world.ts';
import { commit, newFolder, newProject, newRepository, put, read, sh } from '../git/tests/repositories.ts';
import { bringHome, homeOf } from '../git/tree-home.ts';
import { openWorktree } from '../git/worktree.ts';
import { openStore } from '../store/open.ts';
import { folderForTrees, portFor, portOf, treesOn } from '../trees.ts';

const nobody = () => null;
const storeOf = (t: TestContext) => {
  const store = openStore('');
  t.after(() => store.close());
  return store;
};

test('each worktree has ports of its own, the main checkout has none, and those of a folder that is gone are given again', async (t) => {
  const { settings } = storeOf(t);
  const project = newRepository({ 'app/a.txt': 'one\n' });
  const home = newFolder('home');
  const [one, two] = [await openWorktree({ project, home, branch: 'one' }), await openWorktree({ project, home, branch: 'two' })];
  const first = portOf(settings, one.folder)!;
  assert.equal(portOf(settings, path.join(one.folder, 'app')), first, 'a part of it is the same folder');
  assert.equal(portOf(settings, two.folder), first + 10);
  assert.equal(portOf(settings, project), null);
  assert.deepEqual([portFor(settings, one.folder), portFor(settings, project), portFor(settings, undefined)], [{ [portName]: String(first) }, {}, {}]);
  rmSync(one.folder, { recursive: true });
  assert.equal(portOf(settings, (await openWorktree({ project, home, branch: 'three' })).folder), first);
});

test('a worktree is asked for by its branch: a new one, one that is here, one of the server; never one that is open', async () => {
  const { folder: project, server } = newProject();
  const home = newFolder('home');
  sh(project, 'branch', 'here');
  sh(project, 'push', '-q', 'origin', 'here:there');
  sh(project, 'fetch', '-q');
  const made = await openWorktree({ project, home, branch: 'feature/Café né' .replace(' ', '-') });
  assert.deepEqual([path.basename(made.folder), sh(made.folder, 'branch', '--show-current')], ['project-feature-cafe-ne', 'feature/Café-né']);
  assert.equal(sh((await openWorktree({ project, home, branch: 'here' })).folder, 'branch', '--show-current'), 'here');
  assert.equal(sh((await openWorktree({ project, home, branch: 'there' })).folder, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/there');
  await assert.rejects(openWorktree({ project, home, branch: 'here' }), { code: 'open' });
  for (const branch of ['-x', 'a..b', 'a b']) await assert.rejects(openWorktree({ project, home, branch }), { code: 'bad-name' });
  assert.ok(server);
});

test('the folder for worktrees: ours, a whole path, one beside the project; not in the project unless Git ignores it, and not in our data', async () => {
  const top = realpathSync(newRepository({ '.gitignore': '.trees/\n' }));
  const home = realpathSync(newFolder('home'));
  assert.deepEqual(await Promise.all(['', '../trees', '/else/where', '.trees'].map((one) => folderForTrees(top, home, one))), [undefined, path.join(path.dirname(top), 'trees'), '/else/where', path.join(top, '.trees')]);
  for (const one of ['trees', '.', '.git/trees', home, path.join(home, 'x')]) await assert.rejects(folderForTrees(top, home, one), { code: 'cannot' }, one);
});

test('a worktree is brought home whole or as one commit, and neither side is touched by a conflict, open files or a change nobody saw', async () => {
  const project = newRepository({ 'a.txt': 'one\n', 'b.txt': 'b\n' });
  const { folder } = await openWorktree({ project, home: newFolder('home'), branch: 'work' });
  commit(folder, 'Say two', { 'a.txt': 'two\n' });
  commit(folder, 'Add c\n\nWith words', { 'c.txt': 'c\n' });
  commit(project, 'Meanwhile', { 'b.txt': 'B\n' });
  const seen = await homeOf(folder);
  assert.deepEqual([seen.branch, seen.into, seen.commits, seen.conflicts, seen.open, seen.message], ['work', 'main', 2, [], [], 'work\n\n- Say two\n- Add c']);
  await assert.rejects(bringHome(folder, { ...seen, commit: 'f'.repeat(40), how: 'merge' }, nobody), (error: any) => error.stuck.kind === 'refused');
  put(folder, 'a.txt', 'three\n');
  await assert.rejects(bringHome(folder, { ...seen, how: 'merge' }, nobody), (error: any) => error.stuck.why === 'open');
  put(folder, 'a.txt', 'two\n');
  await assert.rejects(bringHome(folder, { ...seen, how: 'merge' }, (at) => (at === realpathSync(project) ? 'Another chat' : null)), (error: any) => error.stuck.kind === 'working');

  const before = sh(project, 'rev-parse', 'HEAD');
  await bringHome(folder, { ...seen, how: 'squash', message: 'Two and c' }, nobody);
  assert.deepEqual([sh(project, 'log', '-1', '--format=%s %P'), read(project, 'a.txt'), read(project, 'b.txt'), read(project, 'c.txt'), sh(project, 'status', '--porcelain')], [`Two and c ${before}`, 'two\n', 'B\n', 'c\n', '']);
  sh(project, 'reset', '-q', '--hard', before);
  await bringHome(folder, { ...(await homeOf(folder)), how: 'merge' }, nobody);
  assert.deepEqual([sh(project, 'log', '-1', '--format=%s'), sh(project, 'rev-parse', 'HEAD^2'), read(project, 'a.txt')], ["Merge branch 'work' into main", seen.commit, 'two\n']);

  commit(project, 'Mine', { 'a.txt': 'mine\n' });
  const head = commit(folder, 'Theirs', { 'a.txt': 'theirs\n' });
  const stuck = await homeOf(folder);
  assert.deepEqual(stuck.conflicts, ['a.txt']);
  await assert.rejects(bringHome(folder, { ...stuck, how: 'merge' }, nobody), (error: any) => error.stuck.kind === 'conflict');
  assert.deepEqual([sh(project, 'status', '--porcelain'), sh(folder, 'status', '--porcelain'), sh(folder, 'rev-parse', 'HEAD')], ['', '', head]);
});

test('worktrees stand where the person wants them, on branches they name; that of a chat goes with it, that of a person stays', async (t) => {
  const w = await openWorld(t, {});
  const project = newRepository();
  w.store.projects.add({ id: 'q', name: 'Q', path: project, missing: false });
  w.store.settings.set('q', 'trees-in', '../beside');
  w.store.settings.set('q', 'branch-names', 'agent/{name}');
  const beside = path.join(realpathSync(path.dirname(project)), 'beside');
  const chatId = await w.begin('Mend it', { projectId: 'q', ownFolder: true });
  const { folder, branch } = w.chat(chatId);
  assert.equal(path.dirname(folder), beside);
  assert.match(branch!, /^agent\/mend-it-\w{4}$/);
  await w.pidOf(chatId);
  assert.equal(w.startOf(chatId).environment?.[portName] ?? null, String(portOf(w.store.settings, folder)));

  const own = await openWorktree({ project, home: w.home, below: beside, branch: 'own' });
  const other = await w.begin('In mine', { projectId: 'q', ownFolder: true, folder: own.folder });
  assert.deepEqual([w.chat(other).branch, w.chat(other).cutFrom], ['own', 'main']);
  const trees = treesOn(w.store, w.home);
  assert.deepEqual([trees.ofChats(folder), trees.ofChats(own.folder), trees.isOfPerson(own.folder)], [folder, null, true]);
  for (const id of [chatId, other]) {
    await w.turns(id, 1);
    await w.act({ type: 'archive', chatId: id, archived: true });
    await w.act({ type: 'delete', chatId: id });
  }
  assert.deepEqual([existsSync(folder), existsSync(own.folder)], [false, true]);
});
