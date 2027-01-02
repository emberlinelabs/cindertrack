import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentEvent } from '../../../protocol/events.ts';
import type { Reply } from '../../tests/house.ts';
import { openHouse } from '../../tests/house.ts';
import { commit, newFolder, newRepository, put, read, sh } from './repositories.ts';

const house = await openHouse();
after(() => house.close());
const { token } = await house.pair();
let projects = 0;

/** The routes of one project, as a signed in device asks for them. */
function panel(folder: string) {
  const id = `p${++projects}`;
  house.store.projects.add({ id, name: id, path: folder, missing: false });
  const address = (name: string, query: Record<string, string>) => `/api/projects/${id}/git/${name}?${new URLSearchParams(query)}`;
  return {
    id,
    get: (name: string, query: Record<string, string> = {}): Promise<Reply> => house.ask(address(name, query), { token }),
    post: (name: string, body: unknown = {}, query: Record<string, string> = {}): Promise<Reply> => house.ask(address(name, query), { method: 'POST', body, token }),
  };
}

test('from no repository to the first commit, a difference, a discard and its way back', async () => {
  const folder = newFolder();
  const { get, post } = panel(folder);
  assert.deepEqual((await get('changes')).body, { state: 'no-repository' });
  assert.equal((await get('branches')).body.error.code, 'no-repository');
  put(folder, 'a.txt', 'one\n');
  assert.equal((await post('make')).status, 200);
  assert.equal((await post('make')).body.error.code, 'there');
  const first = (await get('changes')).body;
  assert.deepEqual([first.state, first.top, first.branch, first.head, first.remote, first.files.length], ['here', folder, 'main', null, null, 1]);
  const { body } = await post('commit', { branch: 'main', message: 'first', files: ['a.txt'] });
  assert.equal(body.commit, sh(folder, 'rev-parse', 'HEAD'));

  put(folder, 'a.txt', 'two\n');
  const { files: [diff], end } = (await get('diff', { path: 'a.txt' })).body;
  assert.equal(end, 1);
  assert.deepEqual(diff.hunks[0].lines, ['-one', '+two']);
  assert.deepEqual((await get('diff', { path: 'a.txt', commit: body.commit })).body.files[0].hunks[0].lines, ['+one']);
  assert.deepEqual((await get('lines', { path: 'a.txt', first: '1', last: '20' })).body, { lines: ['two'] });
  const { files } = (await get('changes')).body;
  const dropped = (await post('discard', { files: [{ path: 'a.txt', mark: files[0].mark }] })).body;
  assert.equal(read(folder, 'a.txt'), 'one\n');
  assert.equal((await get('steps')).body.discarded[0].id, dropped.step);
  const plan = (await get(`steps/${dropped.step}`)).body;
  assert.equal((await post(`steps/${dropped.step}/back`, { token: plan.token })).body.state, 'done');
  assert.equal(read(folder, 'a.txt'), 'two\n');
});

test('a renamed file is chosen by its new name, and its old one goes with it', async () => {
  const folder = newRepository({ 'old.txt': 'a text long enough\n' });
  const { post } = panel(folder);
  sh(folder, 'mv', 'old.txt', 'new.txt');
  assert.equal((await post('commit', { branch: 'main', message: 'moved', files: ['new.txt'] })).status, 200);
  assert.equal(sh(folder, 'status', '--porcelain'), '');
});

test('many chosen files fit into one request, and those that are gone by now do not stop the rest', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'two\n');
  const files = ['a.txt', ...Array.from({ length: 2500 }, (_, at) => `a folder with a long name/and a file that is gone ${at}.txt`)];
  assert.equal((await panel(folder).post('commit', { branch: 'main', message: 'x', files })).status, 200);
  assert.equal(sh(folder, 'status', '--porcelain'), '');
});

test('a worktree is named as Git lists it, and nothing else is taken as a folder', async () => {
  const folder = newRepository();
  const tree = path.join(folder, '../tree');
  sh(folder, 'worktree', 'add', '-q', '-b', 'work', tree);
  put(tree, 'only here.txt', 'x\n');
  const { id, get, post } = panel(folder);
  assert.deepEqual((await get('changes', { folder: tree })).body.files.map((file: { path: string }) => file.path), ['only here.txt']);
  for (const other of [newRepository(), `${tree}/`, `${folder}/../tree`, '/', '']) assert.equal((await get('changes', { folder: other })).status, 404, other);
  assert.equal((await get('worktrees')).body.worktrees.length, 2);
  put(folder, 'only here.txt', 'by the person\n');
  assert.deepEqual((await get('worktrees/overlap')).body.files, [{ path: 'only here.txt', in: [0, 1], clash: true, base: [] }]);
  sh(folder, 'clean', '-fdq');
  assert.equal((await post('worktrees/remove')).body.error.code, 'main-checkout');
  assert.deepEqual((await get('worktrees/loss', { folder: tree })).body.loss.files, ['only here.txt']);
  assert.equal((await post('worktrees/remove', {}, { folder: tree })).body.gone, false);
  assert.ok((await get('worktrees/size', { folder: tree })).body.bytes > 0);
  const { loss } = (await get('worktrees/loss', { folder: tree })).body;
  // Never from under a chat; one that was put away goes on in the project.
  house.addChat('lodger', { projectId: id, folder: tree, title: 'Here' });
  assert.equal((await post('worktrees/remove', { agreed: loss.token }, { folder: tree })).body.error.code, 'lived-in');
  house.store.chats.change('lodger', { archivedAt: 1 });
  assert.deepEqual((await get('worktrees')).body.worktrees[1].chats, [{ id: 'lodger', title: 'Here', isAway: true, isEndedHelper: false }]);
  assert.equal((await post('worktrees/remove', { agreed: loss.token }, { folder: tree })).body.gone, true);
  assert.equal(house.store.chats.get('lodger')!.folder, folder);
});

test('paths that lead out are not understood, and what Git says goes beneath', async () => {
  const folder = newRepository();
  const { get, post, id } = panel(folder);
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', '', './a.txt', 'a\0b']) assert.equal((await get('diff', { path: bad })).status, 400, bad);
  assert.equal((await get('diff', { path: 'a.txt', base: '--output=/tmp/x' })).body.error.code, 'not-understood');
  assert.equal((await house.ask(`/api/projects/${id}/git/changes`)).status, 401);
  assert.equal((await house.ask('/api/projects/none/git/changes', { token })).status, 404);
  const { status, body } = await post('commit', { branch: 'other', message: 'x', files: ['a.txt'] });
  assert.deepEqual([status, body.error.stuck], [409, { kind: 'gone', what: 'branch', name: 'other' }]);
  assert.deepEqual((await post('push')).body, { state: 'refused', trouble: { why: 'no-server', said: '' } });
});

test('a picture as it is, on both sides', async () => {
  const folder = newRepository({ 'old.png': 'a picture, more or less, of one side\n' });
  sh(folder, 'mv', 'old.png', 'new.png');
  const { get } = panel(folder);
  const old = await get('picture', { path: 'new.png', from: 'old.png', side: 'old' });
  assert.deepEqual([old.headers['content-type'], old.headers['x-content-type-options'], old.body], ['image/png', 'nosniff', 'a picture, more or less, of one side\n']);
  assert.equal((await get('picture', { path: 'new.png', side: 'old' })).status, 404);
  assert.equal((await get('picture', { path: 'new.png', side: 'new' })).status, 200);
});

test('a chat at work keeps its folder from being moved, and may be looked at', async () => {
  const folder = newRepository();
  sh(folder, 'branch', 'other');
  sh(folder, 'remote', 'add', 'one', 'nowhere');
  sh(folder, 'remote', 'add', 'two', 'nowhere');
  const { get, post, id } = panel(folder);
  const inside = path.join(folder, '.trees/work');
  sh(folder, 'worktree', 'add', '-q', '-b', 'work', inside);
  house.addChat('elsewhere', { projectId: id, folder: inside, title: 'In a worktree inside', state: 'working' });
  const quiet = (await get('changes')).body;
  assert.deepEqual([quiet.atWork, quiet.remote], [null, { state: 'unknown' }]);
  assert.equal((await get('changes', { folder: inside })).body.atWork, 'In a worktree inside');
  house.addChat('busy', { projectId: id, folder, title: 'Fix the door', state: 'working' });
  assert.equal((await get('changes')).body.atWork, 'Fix the door');
  for (const act of ['branches/switch', 'aside', 'pull', 'bring-in', 'give-up']) {
    const { body } = await post(act, { ref: 'refs/heads/other', solved: [] });
    assert.deepEqual(body.error.stuck, { kind: 'working', chat: 'Fix the door' }, act);
  }
  commit(folder, 'the chat goes on', { 'b.txt': 'b\n' });
  assert.equal((await get('history')).body.commits[0].subject, 'the chat goes on');
});

test('what a chat changed: its own files, committed or not, and how many others there are', async () => {
  const folder = newRepository({ 'mine.txt': 'one\n', 'theirs.txt': 'one\n', 'hand.txt': 'one\n' });
  const { id, get } = panel(folder);
  for (const chat of ['me', 'other']) house.store.chats.add({ id: `${id}-${chat}`, projectId: id, title: chat, adapter: 'scripted', folder, createdAt: Date.now(), options: { model: null, effort: null, permission: 'ask', fast: false } });
  const changed = (itemId: string, name: string, parent?: string): AgentEvent => ({ type: 'act', itemId, act: { kind: 'change', files: [{ path: name, how: 'edit' }] }, state: 'ok', ...(parent && { parent }) });
  house.tell(`${id}-me`, { type: 'turn-began', turnId: 't' }, changed('a', path.join(folder, 'mine.txt')), { type: 'act', itemId: 'h', act: { kind: 'helper', title: 'Reader' }, state: 'running' }, changed('b', 'new.txt', 'h'));
  house.tell(`${id}-other`, { type: 'turn-began', turnId: 't' }, changed('a', 'theirs.txt'));
  for (const name of ['mine.txt', 'theirs.txt', 'hand.txt', 'new.txt']) put(folder, name, 'two\n');

  assert.deepEqual((await get('history', { chat: `${id}-me` })).body.commits.map((one: any) => one.own), [false]);
  const { files, others } = (await get('changes', { chat: `${id}-me` })).body;
  assert.deepEqual([files.map((file: any) => [file.path, file.open, file.by]), others], [
    [['mine.txt', true, [{ chatId: `${id}-me` }]], ['new.txt', true, [{ chatId: `${id}-me`, helper: 'Reader' }]]], 2,
  ]);
  const all = (await get('changes', { chat: `${id}-me`, all: '1' })).body.files;
  assert.deepEqual(all.map((file: any) => [file.path, file.by.length]), [['hand.txt', 0], ['mine.txt', 1], ['new.txt', 1], ['theirs.txt', 1]]);
  assert.equal((await get('changes', { chat: 'none' })).status, 404);

  // Not in the second the chat began in, which counts as before it.
  process.env.GIT_COMMITTER_DATE = new Date(Date.now() + 60_000).toISOString();
  for (const name of ['mine.txt', 'theirs.txt']) {
    sh(folder, 'add', name);
    sh(folder, 'commit', '-qm', name);
  }
  delete process.env.GIT_COMMITTER_DATE;
  assert.deepEqual((await get('history', { chat: `${id}-me` })).body.commits.map((one: any) => [one.subject, one.own]), [['theirs.txt', false], ['mine.txt', true], ['first', false]]);
});

test('who wrote a line: the agent that was seen to, with the model of that turn, and else the commit', async () => {
  const folder = newRepository({ 'src/a.ts': 'by hand\n' });
  const { id, get } = panel(folder);
  house.store.chats.add({ id: `${id}-c`, projectId: id, title: 'The door', adapter: 'scripted', folder, createdAt: 1, options: { model: null, effort: null, permission: 'ask', fast: false } });
  house.tell(`${id}-c`, { type: 'turn-began', turnId: 't' },
    { type: 'act', itemId: 'a', act: { kind: 'change', files: [{ path: path.join(folder, 'src/a.ts'), how: 'edit', diff: '@@ -1 +1,3 @@\n by hand\n+by the agent\n+{\n' }] }, state: 'ok' },
    { type: 'act', itemId: 'b', act: { kind: 'change', files: [{ path: 'src/new.ts', how: 'new', diff: '@@ -0,0 +1 @@\n+all new\n' }] }, state: 'ok' });
  put(folder, 'src/a.ts', 'by hand\nby the agent\n{\nsomebody else\n');
  put(folder, 'src/new.ts', 'all new\nadded\n');
  const { runs, commits, writers } = (await get('writers', { path: 'src/a.ts' })).body;
  assert.deepEqual(runs.map((run: any) => [run.line, run.count, commits[run.commit].subject === 'first', run.writer]), [[1, 1, true, undefined], [2, 2, false, 0], [4, 1, false, undefined]]);
  assert.deepEqual([writers.length, writers[0].title, writers[0].chatId], [1, 'The door', `${id}-c`]);
  const fresh = (await get('writers', { path: 'src/new.ts' })).body;
  assert.deepEqual(fresh.runs.map((run: any) => [run.line, run.count, run.writer]), [[1, 1, 0], [2, 1, undefined]]);
  // The line was there already when the agent put it in once more.
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2001-01-01T00:00:00Z';
  commit(folder, 'long ago');
  delete process.env.GIT_COMMITTER_DATE;
  delete process.env.GIT_AUTHOR_DATE;
  assert.deepEqual((await get('writers', { path: 'src/new.ts' })).body.writers, []);
  assert.equal((await get('writers', { path: 'none.ts' })).status, 404);
});

test('however many chats rest, the panel reads only those that are at work', async () => {
  const folder = newRepository();
  const { id, get } = panel(folder);
  const { chats } = house.store;
  const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
  const add = (name: string, title: string) => chats.add({ id: name, projectId: id, title, adapter: 'scripted', folder, createdAt: 1, options });
  for (let n = 0; n < 300; n++) add(`rests-${n}`, `Rests ${n}`);
  add('works', 'Paint the door');
  house.tell('works', { type: 'turn-began', turnId: 't' });
  const { lines } = chats;
  let read = 0;
  chats.lines = (ids) => {
    const found = lines(ids);
    read += found.length;
    return found;
  };
  try {
    assert.equal((await get('changes')).body.atWork, 'Paint the door');
    assert.equal((await get('changes', { chat: 'works' })).body.atWork, 'Paint the door');
    assert.ok(read < 20, `${read} chats were read`);
  } finally {
    chats.lines = lines;
  }
});

test('before the first commit a new file can be seen: the page asks against the empty tree it was given', async () => {
  const folder = newFolder();
  const { get, post } = panel(folder);
  put(folder, 'a.txt', 'one\n');
  await post('make');
  const { body } = await get('diff', { path: 'a.txt', base: '4b825dc642cb6eb9a060e54bf8d69288fbee4904' });
  assert.deepEqual(body.files?.[0].hunks[0].lines, ['+one'], JSON.stringify(body));
});

test('a worktree is found by a way through a link too, as a chat may name it', async () => {
  const folder = newRepository();
  put(folder, 'a.txt', 'one\n');
  commit(folder, 'first');
  const real = path.join(newFolder(), 'tree');
  sh(folder, 'worktree', 'add', '-q', real, '-b', 'beside');
  const link = path.join(newFolder(), 'link');
  fs.symlinkSync(path.dirname(real), link);
  put(real, 'b.txt', 'two\n');
  const { body } = await panel(folder).get('changes', { folder: path.join(link, 'tree') });
  assert.deepEqual([body.state, body.branch, body.files?.map((one: { path: string }) => one.path)], ['here', 'beside', ['b.txt']], JSON.stringify(body).slice(0, 200));
});

test('without Git it is said that Git is missing, and what to do', async (t) => {
  const { get } = panel(newRepository());
  const before = process.env.PATH;
  t.after(() => (process.env.PATH = before));
  process.env.PATH = newFolder();
  const answer = await get('changes');
  assert.deepEqual([answer.status, answer.body.error.code], [409, 'no-git'], JSON.stringify(answer.body));
  assert.match(answer.body.error.text, /^Git is not installed on this computer/);
});
