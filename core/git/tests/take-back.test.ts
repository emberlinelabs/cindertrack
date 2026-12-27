import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groundOf } from '../landed.ts';
import type { Server } from '../push.ts';
import { Stop } from '../stuck.ts';
import { redone, takeBack, takesBack, type Backing, type Work } from '../take-back.ts';
import { commit, hook, newFolder, newProject, newRepository, pushFromElsewhere, put, read, replaceGit, sh } from './repositories.ts';

const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall');
const id = (folder: string, name = 'main') => sh(folder, 'rev-parse', name);

/** The work between two commits of `main`, as a landing keeps it. */
const workIn = async (folder: string, base: string, landed: string, files: string[] | null = null): Promise<Work> => ({ commit: landed, ground: await groundOf(folder, base, landed), files });
const back = (folder: string, work: Work, more: { server?: Server; note?: Backing; mustRest?: (folders: string[]) => void } = {}) => {
  const notes: Backing[] = [];
  const done = takeBack({ top: folder, into: 'main', server: more.server ?? null, work, message: 'Take back' }, { note: async (note) => void notes.push({ ...note }), mustRest: more.mustRest ?? (() => {}) }, more.note);
  return Object.assign(done, { notes });
};

/** A branch with three commits beside a commit in main, merged there as a landing does: main into the branch, then main forward. */
async function merged() {
  const folder = newRepository({ 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n9\n', 'gone.txt': 'was\n' });
  const base = id(folder);
  sh(folder, 'checkout', '-q', '-b', 'goal');
  commit(folder, 'g1', { 'new.txt': 'new\n' });
  sh(folder, 'rm', '-q', 'gone.txt');
  commit(folder, 'g2');
  commit(folder, 'g3', { 'a.txt': '1\nTWO\n3\n4\n5\n6\n7\n8\n9\n' });
  sh(folder, 'checkout', '-q', 'main');
  commit(folder, 'other', { 'other.txt': 'other\n' });
  sh(folder, 'checkout', '-q', 'goal');
  sh(folder, 'merge', '-q', '--no-edit', 'main');
  const landed = id(folder, 'goal');
  sh(folder, 'checkout', '-q', 'main');
  sh(folder, 'merge', '-q', '--ff-only', 'goal');
  return { folder, base, landed, work: await workIn(folder, base, landed) };
}

test('a landing by a merge is undone by one commit; what others brought and what came later stays, file by file', async () => {
  const { folder, work } = await merged();
  commit(folder, 'later', { 'a.txt': '1\nTWO\n3\n4\n5\n6\n7\n8\nNINE\n', 'later.txt': 'later\n' });
  const before = id(folder);
  put(folder, 'mine.txt', 'mine\n');
  assert.deepEqual(await takesBack(folder, { into: 'main', server: null, work, commits: 3 }), { commits: 3, others: 0 });
  const undone = await back(folder, work);
  assert.deepEqual([undone, sh(folder, 'rev-parse', 'main^')], [id(folder), before]);
  assert.deepEqual(['a.txt', 'gone.txt', 'other.txt', 'later.txt'].map((file) => read(folder, file)), ['1\n2\n3\n4\n5\n6\n7\n8\nNINE\n', 'was\n', 'other\n', 'later\n']);
  assert.equal(sh(folder, 'ls-files'), 'a.txt\ngone.txt\nlater.txt\nother.txt');
  assert.deepEqual([status(folder), sh(folder, 'log', '-1', '--format=%s %an')], ['?? mine.txt', 'Take back Person']);

  assert.equal(await takesBack(folder, { into: 'main', server: null, work, commits: 3 }), null, 'twice there is nothing to undo');
  assert.equal(await back(folder, work), null);
  assert.equal(id(folder), undone);
});

test('three commits put there by moving the branch forward, and one commit in the project\'s folder between those of the person', async () => {
  const folder = newRepository();
  const base = id(folder);
  for (const n of [1, 2, 3]) commit(folder, `g${n}`, { [`g${n}.txt`]: `${n}\n`, 'a.txt': `${n}\n` });
  const work = await workIn(folder, base, id(folder));
  await back(folder, work);
  assert.deepEqual([sh(folder, 'ls-files'), read(folder, 'a.txt'), status(folder)], ['a.txt', 'one\n', '']);

  const second = id(folder);
  commit(folder, 'mine', { 'mine.txt': 'mine\n' });
  const landed = commit(folder, 'goal', { 'a.txt': 'goal\n', 'b.txt': 'goal\n' });
  await back(folder, await workIn(folder, second, landed, ['a.txt', 'b.txt']));
  assert.deepEqual([sh(folder, 'ls-files'), read(folder, 'a.txt')], ['a.txt\nmine.txt', 'one\n'], 'the commit of the person in between is not the goal\'s');
});

test('what came later on the same lines is a conflict: nothing changes, and nothing is half done', async () => {
  const { folder, work } = await merged();
  const before = commit(folder, 'later', { 'a.txt': '1\nTWO AND MORE\n3\n4\n5\n6\n7\n8\n9\n' });
  put(folder, 'mine.txt', 'mine\n');
  assert.deepEqual(await takesBack(folder, { into: 'main', server: null, work, commits: 3 }), { commits: 3, others: 0 });
  await assert.rejects(back(folder, work), (error) => error instanceof Stop && error.stuck.kind === 'conflict' && error.stuck.files.join() === 'a.txt' && error.stuck.with === 'main');
  assert.deepEqual([id(folder), status(folder)], [before, '?? mine.txt']);
});

test('open work of the person in a file it touches stops it, in another one it stays; a chat at work there is waited for', async () => {
  const { folder, work, landed } = await merged();
  put(folder, 'a.txt', 'mine\n');
  await assert.rejects(back(folder, work), (error) => error instanceof Stop && error.stuck.kind === 'dirty' && error.stuck.files.join() === 'a.txt');
  assert.deepEqual([id(folder), read(folder, 'a.txt')], [landed, 'mine\n']);
  sh(folder, 'checkout', '-q', 'a.txt');
  // One that it would bring back, and somebody has put there again.
  put(folder, 'gone.txt', 'mine\n');
  await assert.rejects(back(folder, work), (error) => error instanceof Stop && error.stuck.kind === 'dirty' && error.stuck.why === 'untracked');
  assert.equal(read(folder, 'gone.txt'), 'mine\n');
  sh(folder, 'clean', '-qf');
  await assert.rejects(back(folder, work, { mustRest: (folders) => { throw new Stop({ kind: 'working', chat: folders.join() }); } }), (error) => error instanceof Stop && error.stuck.kind === 'working');
  assert.equal(id(folder), landed);
  put(folder, 'other.txt', 'mine\n');
  await back(folder, work);
  assert.deepEqual([status(folder), read(folder, 'other.txt')], [' M other.txt', 'mine\n']);
});

test('where the project pushes the server has it too, on top of what others pushed; a server that says no changes nothing here', async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n' });
  const base = id(folder);
  const landed = commit(folder, 'goal', { 'a.txt': 'goal\n' });
  sh(folder, 'push', '-q');
  const work = await workIn(folder, base, landed);
  const place = { remote: 'origin', branch: 'main' };
  hook(server, 'pre-receive', 'echo not today >&2; exit 1');
  await assert.rejects(back(folder, work, { server: place }), (error) => error instanceof Stop && error.stuck.kind === 'refused' && /not today/.test(error.stuck.said));
  assert.deepEqual([id(folder), id(server)], [landed, landed]);
  hook(server, 'pre-receive', 'exit 0');
  pushFromElsewhere(server, { 'there.txt': 'there\n' });
  const undone = await back(folder, work, { server: place });
  assert.deepEqual([id(folder), id(server)], [undone, undone]);
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'there.txt')], ['one\n', 'there\n']);

  // Commits of the person that the server lacks would go along, which is said; where both have some, nothing is done.
  const again = commit(folder, 'goal again', { 'a.txt': 'goal\n' });
  sh(folder, 'push', '-q');
  commit(folder, 'mine', { 'mine.txt': 'mine\n' });
  const its = await workIn(folder, undone!, again);
  assert.deepEqual(await takesBack(folder, { into: 'main', server: place, work: its, commits: 1 }), { commits: 1, others: 1 });
  pushFromElsewhere(server, { 'more.txt': 'more\n' });
  const [here, there] = [id(folder), id(server)];
  await assert.rejects(back(folder, its, { server: place }), (error) => error instanceof Stop && error.stuck.kind === 'refused');
  assert.deepEqual([id(folder), id(server)], [here, there]);
});

test('cut off while Git writes the files, the next one ends it', async () => {
  const { folder, work, landed } = await merged();
  const restore = replaceGit(`case "$*" in *--ff-only*) printf 'was\\n' > gone.txt; exit 137;; esac\nexec "$GIT" "$@"`);
  const cut = back(folder, work);
  await assert.rejects(cut).finally(restore);
  // As a kill leaves it: the note, and a part of the files.
  const note = cut.notes.at(-1)!;
  assert.deepEqual([note.touching, id(folder)], [true, landed]);
  put(folder, 'gone.txt', 'was\n');
  assert.equal(await back(folder, work, { note }), note.commit);
  assert.deepEqual([id(folder), status(folder), read(folder, 'gone.txt')], [note.commit, '', 'was\n']);
});

test('a branch that is checked out nowhere is undone too, and a commit that is not in it is not offered', async () => {
  const { folder, work } = await merged();
  sh(folder, 'checkout', '-q', '-b', 'elsewhere');
  const undone = await back(folder, work);
  assert.deepEqual([id(folder), status(folder), read(folder, 'new.txt')], [undone, '', 'new\n']);
  const lone = sh(folder, 'commit-tree', '-m', 'x', 'HEAD^{tree}');
  assert.equal(await takesBack(folder, { into: 'main', server: null, work: { ...work, commit: lone }, commits: 1 }), null);
  assert.equal(await takesBack(folder, { into: 'nowhere', server: null, work, commits: 1 }), null);
});

test('the work is put on top of the branch again as it was', async () => {
  const { folder, work } = await merged();
  const tree = id(folder, 'main^{tree}');
  await back(folder, work);
  assert.equal(await redone(folder, id(folder), work), tree);
  commit(folder, 'later', { 'a.txt': 'all new\n' });
  await assert.rejects(redone(folder, id(folder), work), (error) => error instanceof Stop && error.stuck.kind === 'conflict');
});
