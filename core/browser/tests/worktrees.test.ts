import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { groundsOfOwner, groundsWithin } from '../../files/grounds.ts';
import { newFolder, newRepository, put, sh } from '../../git/tests/repositories.ts';
import { openStore } from '../../store/open.ts';
import { createBrowser, type Ports } from '../browser.ts';
import { portsUnder } from '../ports.ts';
import { worktreesOf } from '../worktrees.ts';

/** Projects by their id, and whether an agent of `p` may open a port. Git, the programs and the look at them are real; Chrome is never started. */
function worldOf(t: TestContext, projects: Record<string, string>, options: Partial<Ports> = {}) {
  const home = options.home ?? newFolder('data');
  const store = openStore('');
  for (const [id, folder] of Object.entries(projects)) store.projects.add({ id, name: id, path: folder, missing: false });
  const browser = createBrowser({ store, home, corePorts: () => [], keep: () => assert.fail(), ...options });
  t.after(async () => {
    await browser.end();
    store.close();
  });
  return {
    store,
    async answer(port: number) {
      const verdict = await browser.mayOpen(`http://localhost:${port}`, { who: 'agent', projectId: 'p' });
      return verdict.ok ? 'open' : verdict.code;
    },
  };
}

/** A program that listens and was started in this folder; its port. */
async function listener(t: TestContext, cwd: string, argv0 = process.execPath): Promise<number> {
  const code = `const s = require('node:http').createServer().listen(0, '127.0.0.1', () => console.log(s.address().port))`;
  const child = spawn(process.execPath, ['-e', code], { cwd, argv0, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  return Number((await once(child.stdout, 'data'))[0]);
}

function worktree(repository: string, folder = path.join(newFolder('beside'), 'tree')): string {
  sh(repository, 'worktree', 'add', '-q', '--detach', folder);
  return folder;
}

/** What an agent can write that may only write in the repository. */
function entry(repository: string, folder: string, name = 'forged'): string {
  const at = path.join(repository, '.git/worktrees', name);
  put(at, 'gitdir', `${folder}/.git\n`);
  put(at, 'commondir', '../..\n');
  put(at, 'HEAD', `${sh(repository, 'rev-parse', 'HEAD')}\n`);
  return at;
}

const look = (project: string, others: string[] = [], home = newFolder('data')) => worktreesOf(project, { home, others });

test('an agent may open what runs in a worktree of its project, also in one it made itself', async (t) => {
  const project = newRepository({ 'web/a.txt': 'one\n' });
  const { answer } = worldOf(t, { p: project });
  const tree = worktree(project);
  const [inTree, beside] = [await listener(t, path.join(tree, 'web')), await listener(t, path.dirname(tree))];
  assert.equal(await answer(inTree), 'open');
  assert.equal(await answer(beside), 'closed', 'the folder around it is not of the project');
  sh(project, 'worktree', 'remove', '--force', tree);
  mkdirSync(tree);
  assert.equal(await answer(await listener(t, tree)), 'closed', 'what is there after the worktree is gone is something else');
});

test('what runs in another project stays closed, also where that is a worktree of the same repository or lies in one', async (t) => {
  const project = newRepository({ 'web/a.txt': 'one\n' });
  const [theirs, around, ofChat] = [worktree(project), worktree(project), worktree(project)];
  const { store, answer } = worldOf(t, { p: project, theirs, inside: path.join(around, 'web') });
  store.chats.add({ id: 'c', projectId: 'theirs', title: '', adapter: 'claude', folder: ofChat, createdAt: 0, options: { model: null, effort: null, permission: 'free', fast: false } });
  for (const folder of [theirs, path.join(theirs, 'web'), path.join(around, 'web'), ofChat]) assert.equal(await answer(await listener(t, folder)), 'closed', folder);
  store.chats.change('c', { archivedAt: 1 });
  assert.equal(await answer(await listener(t, ofChat)), 'closed', 'also when the chat is archived');
  store.shown.setOff('theirs', 1);
  for (const folder of [theirs, ofChat]) assert.equal(await answer(await listener(t, folder)), 'closed', 'and when the project was taken off the list');

  const wide = newFolder('wide');
  assert.deepEqual(await look(project, [theirs, around, ofChat, wide]), []);
  worktree(project, path.join(wide, 'tree'));
  assert.deepEqual(await look(project, [theirs, around, ofChat, wide]), [], 'nor one that was made in the folder of another project');
});

test('a worktree that becomes a link after it was looked at does not lead into another project', async (t) => {
  const project = newRepository();
  const [tree, theirs] = [worktree(project), newFolder('theirs')];
  const port = await listener(t, theirs);
  const { answer } = worldOf(t, { p: project, theirs }, {
    projectPorts(folders, home, trees) {
      assert.deepEqual(trees, [tree]);
      renameSync(tree, `${tree}-away`);
      symlinkSync(theirs, tree);
      return portsUnder(folders, home, trees);
    },
  });
  assert.equal(await answer(port), 'closed');
});

test('a worktree outside of what the person may open stays closed to their agents', async (t) => {
  const project = newRepository();
  const tree = worktree(project);
  const port = await listener(t, tree);
  const guest = worldOf(t, { p: project }, { mayOpen: groundsWithin(() => [project]).has });
  assert.equal(await guest.answer(port), 'closed');
  assert.equal(await guest.answer(await listener(t, project)), 'open');

  const home = newFolder('data');
  const ofGuest = worktree(project, path.join(home, 'people/somebody/tree'));
  const owner = worldOf(t, { p: project }, { home, mayOpen: groundsOfOwner(home).has });
  assert.equal(await owner.answer(await listener(t, ofGuest)), 'closed');
  assert.equal(await owner.answer(port), 'open');
});

test('a folder is not opened because an agent wrote its name among the worktrees', async (t) => {
  const project = newRepository();
  const [plain, repository] = [newFolder('plain'), newRepository()];
  const theirTree = worktree(repository);
  for (const [at, folder] of [plain, repository, theirTree].entries()) entry(project, folder, `forged-${at}`);
  assert.equal(sh(project, 'worktree', 'list').split('\n').length, 4, 'Git itself believes it');
  const { answer } = worldOf(t, { p: project });
  for (const folder of [plain, repository, theirTree]) assert.equal(await answer(await listener(t, folder)), 'closed', folder);
});

test('no link and no file in the own repository makes the worktrees of another one its own', async () => {
  const other = newRepository();
  const theirs = worktree(other);
  const their = path.join(other, '.git');
  assert.deepEqual(await look(other), [theirs]);

  const linkedEntry = newRepository();
  mkdirSync(path.join(linkedEntry, '.git/worktrees'));
  symlinkSync(path.join(their, 'worktrees/tree'), path.join(linkedEntry, '.git/worktrees/tree'));
  const linkedList = newRepository();
  symlinkSync(path.join(their, 'worktrees'), path.join(linkedList, '.git/worktrees'));
  const linkedGit = newFolder('project');
  symlinkSync(their, path.join(linkedGit, '.git'));
  const named = newFolder('project');
  put(named, '.git', `gitdir: ${their}\n`);
  const common = newRepository();
  put(common, '.git/commondir', `${their}\n`);
  assert.match(sh(common, 'worktree', 'list'), new RegExp(theirs), 'Git itself believes it');
  for (const project of [linkedEntry, linkedList, linkedGit, named, common]) assert.deepEqual(await look(project), [], project);
});

test('a worktree that was replaced, copied or moved by hand does not lead to where it stood or stands', async () => {
  const project = newRepository({ 'web/a.txt': 'one\n' });
  const [replaced, moved] = [worktree(project), worktree(project)];
  const elsewhere = newFolder('elsewhere');
  mkdirSync(path.join(elsewhere, 'web'));
  cpSync(moved, path.join(path.dirname(moved), 'copy'), { recursive: true });
  renameSync(moved, path.join(path.dirname(moved), 'new'));
  rmSync(replaced, { recursive: true });
  symlinkSync(elsewhere, replaced);
  assert.deepEqual(await look(project), []);

  const tree = worktree(project);
  assert.deepEqual(await look(path.join(project, 'web')), [path.join(tree, 'web')]);
  rmSync(path.join(tree, 'web'), { recursive: true });
  symlinkSync(elsewhere, path.join(tree, 'web'));
  assert.deepEqual(await look(path.join(project, 'web')), [], 'a link in the worktree leads out of it');
});

test('a worktree as wide as the home folder, our data, the temporary one or the project itself is none', async (t) => {
  const project = newRepository();
  const home = path.join(newFolder('around'), 'data');
  mkdirSync(home);
  // Apart from the rest, which all lies in the home folder of the tests and would stand in for each other.
  const [person, passing] = [newFolder('person'), newFolder('passing')];
  const before = { ...process.env };
  t.after(() => void (process.env = before));
  Object.assign(process.env, { HOME: person, USERPROFILE: person, TMPDIR: passing });
  assert.equal(homedir(), person);
  const wide = [person, passing, path.dirname(home), home, path.dirname(project)];
  for (const [at, folder] of wide.entries()) put(folder, '.git', `gitdir: ${entry(project, folder, `wide-${at}`)}\n`);
  assert.deepEqual(await look(project, [], home), []);
  const narrow = newFolder('narrow');
  put(narrow, '.git', `gitdir: ${entry(project, narrow)}\n`);
  assert.deepEqual(await look(project, [], home), [narrow], 'the marks themselves are right');
});

test('a project gets worktrees only of a repository of its own', async () => {
  const plain = newFolder('plain');
  assert.deepEqual(await look(plain), []);
  assert.deepEqual(await look(path.join(plain, 'gone')), []);

  const project = newRepository({ 'web/a.txt': 'one\n', 'core/a.txt': 'one\n' });
  const tree = worktree(project);
  assert.deepEqual(await look(project), [tree]);
  assert.deepEqual(await look(path.join(project, 'web')), [path.join(tree, 'web')], 'of a part of a repository only the same part');
  mkdirSync(path.join(tree, 'ghost'));
  assert.deepEqual(await look(path.join(project, 'ghost')), [], 'a project whose folder is gone is nowhere else either');
  assert.deepEqual(await look(tree), [], 'a worktree that is a project itself has none, and not the main checkout');

  const bare = newFolder('bare.git');
  sh(bare, 'clone', '-q', '--bare', project, '.');
  worktree(bare);
  assert.deepEqual(await look(bare), []);
});

test('what cannot be read is passed by, and nothing waits for it', { skip: process.platform === 'win32' }, async () => {
  const project = newRepository();
  const tree = worktree(project);
  const [pipe, big] = [newFolder('pipe'), newFolder('big')];
  entry(project, pipe, 'pipe');
  execFileSync('mkfifo', [path.join(pipe, '.git')]);
  mkdirSync(path.join(project, '.git/worktrees/none'));
  mkdirSync(path.join(project, '.git/worktrees/folder/gitdir'), { recursive: true });
  mkdirSync(path.join(project, '.git/worktrees/waits'));
  execFileSync('mkfifo', [path.join(project, '.git/worktrees/waits/gitdir')]);
  writeFileSync(path.join(big, '.git'), `gitdir: ${entry(project, big, 'big')}${'\n'.repeat(100_000)}`);
  assert.deepEqual(await look(project), [tree]);
});

test('CinderTrack itself and an agent stay closed in a worktree too', async (t) => {
  const project = newRepository();
  const tree = worktree(project);
  const [own, agent, program] = [await listener(t, tree), await listener(t, tree, 'claude'), await listener(t, tree)];
  const { answer } = worldOf(t, { p: project }, { corePorts: () => [own] });
  assert.deepEqual([await answer(own), await answer(agent), await answer(program)], ['own', 'closed', 'open']);
});
