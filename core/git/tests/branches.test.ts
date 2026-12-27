import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bringAside, createBranch, deleteBranch, dropAside, listAside, listBranches, putAside, switchTo } from '../branches.ts';
import { filesOf, giveUp, goOn, history, pick } from '../history.ts';
import { commit, hook, newFolder, newProject, newRepository, pushFromElsewhere, put, read, sh } from './repositories.ts';

const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall').split('\n').filter(Boolean);
const current = (folder: string) => sh(folder, 'branch', '--show-current');

/** `other` differs from `main` in a.txt and has a file of its own. */
function twoBranches(): string {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n', '.gitignore': 'secret\n' });
  sh(folder, 'checkout', '-qb', 'other');
  commit(folder, 'other', { 'a.txt': 'other\n', 'own.txt': 'own\n' });
  sh(folder, 'checkout', '-q', 'main');
  return folder;
}

test('branches with where they are checked out; a search; a server\'s branch gets one here', async () => {
  const { folder, server } = newProject();
  sh(folder, 'push', '-q', 'origin', 'main:feature/far');
  sh(folder, 'branch', '-q', 'near');
  sh(folder, 'remote', 'set-head', 'origin', 'main');
  const all = await listBranches(folder);
  assert.deepEqual(all.map((branch) => [branch.name, branch.remote, branch.folder]).toSorted(), [['feature/far', 'origin', null], ['main', null, folder], ['main', 'origin', null], ['near', null, null]]);
  assert.deepEqual((await listBranches(folder, 'FAR')).map((branch) => branch.ref), ['refs/remotes/origin/feature/far']);
  assert.deepEqual(await switchTo(folder, 'refs/remotes/origin/feature/far'), { state: 'done', branch: 'feature/far', aside: null });
  assert.equal(sh(folder, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feature/far');
  assert.ok(server);
});

test('each branch says how it stands to the one it follows on a server, where it was asked for', async () => {
  const { folder, server } = newProject();
  pushFromElsewhere(server, { 'far.txt': 'far\n' });
  commit(folder, 'mine', { 'a.txt': 'two\n' });
  commit(folder, 'mine too', { 'a.txt': 'three\n' });
  sh(folder, 'fetch', '-q');
  sh(folder, 'branch', '-q', '--no-track', 'alone');
  const counts = async (counted: boolean) => Object.fromEntries((await listBranches(folder, '', { counted })).filter(({ remote }) => remote === null).map(({ name, ahead, behind }) => [name, [ahead, behind]]));
  assert.deepEqual(await counts(true), { main: [2, 1], alone: [undefined, undefined] });
  assert.deepEqual((await counts(false)).main, [undefined, undefined]);
});

test('the history says whether the last commit can be taken back: only what is open here, on no server, and no merge', async () => {
  const { folder } = newProject();
  const loose = async (of?: string) => (await history(folder, of ? { of } : {})).loose;
  assert.equal(await loose(), false, 'it is on the server');
  commit(folder, 'mine', { 'a.txt': 'two\n' });
  assert.deepEqual([await loose(), await loose('refs/heads/main'), await loose('refs/remotes/origin/main')], [true, true, undefined]);
  sh(folder, 'checkout', '-qb', 'side', 'HEAD^');
  commit(folder, 'side', { 'b.txt': 'b\n' });
  assert.equal(await loose('refs/heads/main'), undefined, 'another branch is open');
  sh(folder, 'merge', '-q', '--no-edit', 'main');
  assert.equal(await loose(), false, 'a merge');
});

test('changes in the way are named, put aside, and offered on their own branch', async () => {
  const folder = twoBranches();
  put(folder, 'a.txt', 'mine\n');
  put(folder, 'b.txt', 'staged\n');
  sh(folder, 'add', 'b.txt');
  put(folder, 'new.txt', 'new\n');
  const before = status(folder);
  put(folder, '../note', '');
  sh(folder, 'stash', 'list');
  assert.deepEqual(await switchTo(folder, 'refs/heads/other'), { state: 'in-the-way', files: ['a.txt'] });
  assert.deepEqual([current(folder), status(folder)], ['main', before]);

  const done = await switchTo(folder, 'refs/heads/other', { aside: true });
  assert.ok(done.state === 'done' && done.aside);
  assert.deepEqual([current(folder), status(folder), read(folder, 'a.txt')], ['other', [], 'other\n']);
  assert.deepEqual((await listAside(folder)).map((step) => [step.id, step.branch, step.files]), [[done.aside, 'main', ['a.txt', 'b.txt', 'new.txt']]]);
  assert.equal(sh(folder, 'stash', 'list'), '');
  await assert.rejects(bringAside(folder, done.aside), { code: 'other-branch' });
  await switchTo(folder, 'refs/heads/main');
  assert.deepEqual(await bringAside(folder, done.aside), { state: 'done' });
  assert.deepEqual(status(folder), before);
  assert.deepEqual(await listAside(folder), []);
});

test('an ignored file that would be written over stops the switch, also with changes put aside for it', async () => {
  const folder = twoBranches();
  sh(folder, 'checkout', '-q', 'other');
  put(folder, 'secret', 'from the branch\n');
  sh(folder, 'add', '-f', 'secret');
  sh(folder, 'commit', '-qm', 'secret');
  sh(folder, 'checkout', '-q', 'main');
  put(folder, 'secret', 'my key\n');
  put(folder, 'a.txt', 'mine\n');
  assert.deepEqual(await switchTo(folder, 'refs/heads/other', { aside: true }), { state: 'in-the-way', files: ['secret'] });
  assert.deepEqual([current(folder), read(folder, 'secret'), status(folder), await listAside(folder)], ['main', 'my key\n', [' M a.txt'], []]);
  sh(folder, 'update-index', '--assume-unchanged', 'a.txt');
  await assert.rejects(putAside(folder), { code: 'hidden' });
});

test('brought back after the branch went on: merged, or a conflict with the copy kept', async () => {
  const folder = newRepository({ 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n', 'b.txt': 'one\n' });
  put(folder, 'a.txt', '1\n2\n3\n4\n5\n6\n7\nmine\n');
  const first = await putAside(folder);
  commit(folder, 'further', { 'a.txt': 'theirs\n2\n3\n4\n5\n6\n7\n8\n' });
  assert.deepEqual(await bringAside(folder, first!), { state: 'done' });
  assert.equal(read(folder, 'a.txt'), 'theirs\n2\n3\n4\n5\n6\n7\nmine\n');

  put(folder, 'b.txt', 'mine\n');
  const second = (await putAside(folder))!;
  put(folder, 'b.txt', 'written since\n');
  await assert.rejects(bringAside(folder, second), { stuck: { kind: 'dirty', why: 'open', files: ['b.txt'], folder } });
  commit(folder, 'theirs', { 'b.txt': 'theirs\n' });
  assert.deepEqual(await bringAside(folder, second), { state: 'conflict', files: ['b.txt'] });
  assert.match(read(folder, 'b.txt'), /^<{7} .*\ntheirs\n={7}\nmine\n>{7} /);
  assert.ok(status(folder).includes('UU b.txt'));
  assert.deepEqual((await listAside(folder)).map((step) => step.id), [second]);
  await dropAside(folder, second);
  assert.deepEqual(await listAside(folder), []);
});

test('refused: a chat at work, looked at again at the last moment; names that are no branch', async () => {
  const folder = twoBranches();
  let asked = 0;
  await assert.rejects(switchTo(folder, 'refs/heads/other', { atWork: () => (++asked > 1 ? 'Fix the door' : null) }), { stuck: { kind: 'working', chat: 'Fix the door' } });
  assert.equal(current(folder), 'main');
  sh(folder, 'tag', 'v1');
  for (const ref of ['refs/tags/v1', 'other', 'HEAD~1', '--detach']) await assert.rejects(switchTo(folder, ref), { stuck: { kind: 'gone', what: 'branch', name: ref } });
  for (const name of ['-x', 'a b', 'a..b', 'HEAD', '@{-1}', '']) await assert.rejects(createBranch(folder, name), { code: 'bad-name' }, name);
  await assert.rejects(createBranch(folder, 'Other'), { code: 'taken' });
  put(folder, 'a.txt', 'mine\n');
  await createBranch(folder, 'café/né');
  assert.deepEqual([current(folder), status(folder)], ['café/né', [' M a.txt']]);
});

test('a branch with work of its own is deleted only on a word, and never where it is checked out', async () => {
  const folder = twoBranches();
  hook(folder, 'post-checkout', 'exit 1');
  const tip = sh(folder, 'rev-parse', 'other');
  assert.deepEqual(await deleteBranch(folder, 'other'), { state: 'ask', tip, commits: 1, aside: 0 });
  await assert.rejects(deleteBranch(folder, 'main'), { code: 'checked-out' });
  assert.equal((await switchTo(folder, 'refs/heads/other')).state, 'done');
  put(folder, 'a.txt', 'x\n');
  await putAside(folder);
  await switchTo(folder, 'refs/heads/main');
  const [kept] = await listAside(folder);
  assert.deepEqual((await filesOf(folder, kept!.commit)).files.map((file) => [file.path, file.how]), kept!.files.map((file) => [file, 'edit']));
  assert.deepEqual(await deleteBranch(folder, 'other'), { state: 'ask', tip, commits: 1, aside: 1 });
  assert.deepEqual(await deleteBranch(folder, 'other', tip), { state: 'done', was: tip });
  assert.deepEqual([sh(folder, 'branch', '--list', 'other'), await listAside(folder)], ['', []]);
});

test('the history of a branch page by page, whose a commit is, and the files of one', async () => {
  const folder = twoBranches();
  put(folder, 'a.txt', 'mine\n');
  await putAside(folder);
  sh(folder, 'tag', 'v1');
  assert.deepEqual((await history(folder)).commits.map((one) => one.subject), ['first']);
  const { tip, commits: [newest, oldest, ...none], more } = await history(folder, { of: 'refs/heads/other' });
  assert.deepEqual([tip, more], [newest!.id, false]);
  assert.deepEqual([newest!.subject, newest!.refs, newest!.parents, oldest!.refs, none], ['other', ['refs/heads/other'], [oldest!.id], ['refs/heads/main', 'refs/tags/v1'], []]);
  const { files, from, message } = await filesOf(folder, newest!.id);
  assert.deepEqual([files.map((file) => [file.path, file.how, file.added]), from, message], [[['a.txt', 'edit', 1], ['own.txt', 'new', 1]], oldest!.id, 'other']);
  assert.equal((await filesOf(folder, oldest!.id)).files.length, 3);
  const empty = newFolder();
  sh(empty, 'init', '-q');
  assert.deepEqual(await history(empty), { tip: null, commits: [], more: false });
  await assert.rejects(history(folder, { of: 'refs/heads/gone' }), { stuck: { kind: 'gone', what: 'branch', name: 'refs/heads/gone' } });

  // What is committed between two pages moves nothing on the next one.
  sh(folder, 'checkout', '-q', 'other');
  const page = await history(folder, { most: 1 });
  commit(folder, 'late', { 'own.txt': 'late\n' });
  assert.deepEqual([page.more, (await history(folder, { of: page.tip!, skip: 1, most: 1 })).commits.map((one) => one.subject)], [true, ['first']]);
  const marked = async (paths: string[] | null) => (await history(folder, { own: { began: oldest!.id, paths } })).commits.map((one) => one.own);
  assert.deepEqual([await marked(['own.txt', '*.txt']), await marked(['a.txt']), await marked([]), await marked(null)], [[true, true, false], [false, true, false], [false, false, false], [true, true, false]]);
});

test('a commit of another branch: applied, here already, in conflict and gone on with, or given up', async () => {
  const folder = twoBranches();
  const other = sh(folder, 'rev-parse', 'other');
  assert.deepEqual(await pick(folder, other), { state: 'done' });
  assert.equal(read(folder, 'own.txt'), 'own\n');
  assert.deepEqual(await pick(folder, other), { state: 'nothing' });
  await assert.rejects(giveUp(folder), { code: 'moved' });

  commit(folder, 'mine', { 'a.txt': 'mine\n' });
  sh(folder, 'checkout', '-q', 'other');
  const theirs = commit(folder, 'theirs', { 'a.txt': 'theirs\n', 'own.txt': 'further\n' });
  sh(folder, 'checkout', '-q', 'main');
  assert.deepEqual(await pick(folder, theirs), { state: 'half', files: ['a.txt'] });
  await assert.rejects(goOn(folder, ['a.txt']), { stuck: { kind: 'conflict', files: ['a.txt'] } });
  await giveUp(folder);
  assert.deepEqual([read(folder, 'a.txt'), status(folder)], ['mine\n', []]);
  await pick(folder, theirs);
  put(folder, 'a.txt', 'both\n');
  await assert.rejects(goOn(folder, []), { stuck: { kind: 'conflict', files: ['a.txt'] } });
  assert.deepEqual(await goOn(folder, ['a.txt']), { state: 'done' });
  assert.deepEqual([sh(folder, 'log', '-1', '--format=%s'), sh(folder, 'show', 'HEAD:a.txt'), status(folder)], ['theirs', 'both', []]);
  assert.equal(existsSync(path.join(folder, '.git/CHERRY_PICK_HEAD')), false);
});
