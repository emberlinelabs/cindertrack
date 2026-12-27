import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fetchAll, freshest, pull, pushBranch, pushOver, remoteState, withAside } from '../exchange.ts';
import { bringAside, listAside } from '../branches.ts';
import { giveUp } from '../history.ts';
import { Stop } from '../stuck.ts';
import { commit, hook, newProject, newRepository, pushFromElsewhere, put, read, replaceGit, sh } from './repositories.ts';

const state = async (folder: string, branch: string) => {
  const found = await remoteState(folder, branch);
  return found.state === 'published' ? [found.branch, found.ahead, found.behind] : found;
};

test('ahead, behind, not published, gone; a branch that follows the one it was cut from has no place of its own', async () => {
  const { folder, server } = newProject();
  commit(folder, 'mine', { 'b.txt': 'b\n' });
  pushFromElsewhere(server, { 'c.txt': 'c\n' });
  assert.deepEqual(await state(folder, 'main'), ['main', 1, 0]);
  assert.deepEqual(await fetchAll(folder), { state: 'done' });
  assert.deepEqual(await state(folder, 'main'), ['main', 1, 1]);
  assert.deepEqual(await remoteState(newRepository(), 'main'), { state: 'no-server' });

  sh(folder, 'checkout', '-q', '-b', 'work', 'origin/main');
  assert.deepEqual(await state(folder, 'work'), { state: 'unpublished', remote: 'origin', branch: 'work' });
  const id = commit(folder, 'work', { 'w.txt': 'w\n' });
  assert.deepEqual(await pushBranch(folder), { state: 'done', commit: id });
  assert.equal(sh(server, 'rev-parse', 'work'), id);
  assert.notEqual(sh(server, 'rev-parse', 'main'), id);
  assert.deepEqual(await state(folder, 'work'), ['work', 0, 0]);
  sh(server, 'branch', '-D', 'work');
  await fetchAll(folder);
  assert.deepEqual(await state(folder, 'work'), { state: 'gone', remote: 'origin', branch: 'work' });
});

test('pull: forward, by a merge, and a conflict that stands half done', async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n' });
  const theirs = pushFromElsewhere(server, { 'b.txt': 'b\n' });
  put(folder, 'a.txt', 'mine, not committed\n');
  assert.deepEqual(await pull(folder), { state: 'done' });
  assert.deepEqual([sh(folder, 'rev-parse', 'HEAD'), read(folder, 'a.txt')], [theirs, 'mine, not committed\n']);
  pushFromElsewhere(server, { 'a.txt': 'theirs\n' });
  await assert.rejects(pull(folder), { stuck: { kind: 'dirty', why: 'open', files: ['a.txt'], folder } });

  commit(folder, 'mine');
  put(folder, 'open.txt', 'x\n');
  assert.deepEqual(await pull(folder), { state: 'half', files: ['a.txt'] });
  assert.match(read(folder, 'a.txt'), /<{7}/);
  await giveUp(folder);
  assert.equal(read(folder, 'a.txt'), 'mine, not committed\n');
  await assert.rejects(pull(folder, () => 'A chat'), { stuck: { kind: 'working', chat: 'A chat' } });
});

test('a pull puts only the files aside that are in its way, and gives them back where it cannot be done all the same', async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  pushFromElsewhere(server, { 'a.txt': 'theirs\n', 'new.txt': 'theirs\n' });
  for (const name of ['a.txt', 'b.txt', 'new.txt']) put(folder, name, 'mine\n');
  assert.deepEqual(await pull(folder, undefined, { aside: true }), { state: 'done' });
  assert.deepEqual(['a.txt', 'b.txt', 'new.txt'].map((name) => read(folder, name)), ['theirs\n', 'mine\n', 'theirs\n']);
  const kept = await listAside(folder);
  assert.deepEqual(kept.flatMap(({ files }) => files).sort(), ['a.txt', 'new.txt']);
  assert.ok(kept.every(({ branch }) => branch === 'main'), 'offered again on this branch');
  assert.equal((await bringAside(folder, kept.find(({ files }) => files.includes('a.txt'))!.id)).state, 'conflict', 'nothing is written over');

  const other = newProject({ 'a.txt': 'one\n' });
  pushFromElsewhere(other.server, { 'a.txt': 'theirs\n', 'out.txt': 'theirs\n' });
  put(other.folder, 'a.txt', 'mine\n');
  put(other.folder, 'out.txt', 'ignored\n');
  put(other.folder, '.git/info/exclude', 'out.txt\n');
  await assert.rejects(pull(other.folder, undefined, { aside: true }), { stuck: { kind: 'dirty', why: 'untracked', files: ['out.txt'], folder: other.folder } });
  assert.deepEqual([read(other.folder, 'a.txt'), read(other.folder, 'out.txt'), await listAside(other.folder)], ['mine\n', 'ignored\n', []]);
});

test('what was put aside comes back whatever goes wrong next, and one that cannot holds up no other', async () => {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const isOpen = (file: string) => new Stop({ kind: 'dirty', why: 'open', files: [file], folder });
  const mine = () => { for (const name of ['a.txt', 'b.txt']) put(folder, name, 'mine\n'); };
  /** What the work meets, one step each time it is tried. */
  const meets = (...steps: (() => Error)[]) => withAside(folder, () => null, async () => { throw steps.shift()!(); });
  mine();
  await assert.rejects(meets(() => isOpen('a.txt'), () => isOpen('b.txt'), () => { put(folder, 'b.txt', 'newer\n'); return new Error('No'); }), { message: 'No' });
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'b.txt')], ['mine\n', 'newer\n']);
  assert.deepEqual((await listAside(folder)).map(({ files }) => files), [['b.txt']], 'still offered');

  sh(folder, 'checkout', '-q', '.');
  mine();
  await assert.rejects(meets(() => isOpen('a.txt'), () => { sh(folder, 'update-index', '--assume-unchanged', 'b.txt'); return isOpen('b.txt'); }), { code: 'hidden' });
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'b.txt')], ['mine\n', 'mine\n']);
});

test('each refusal of a push by its own reason, whatever a hook prints', async () => {
  const { folder, server } = newProject();
  const why = async () => {
    const pushed = await pushBranch(folder);
    return pushed.state === 'refused' ? pushed.trouble.why : pushed.state;
  };
  commit(folder, 'mine', { 'b.txt': 'b\n' });
  hook(folder, 'pre-push', 'echo "! [rejected] main -> main (fetch first)"; echo "! [rejected] main -> main (fetch first)" >&2; exit 1');
  assert.equal(await why(), 'hook');
  rmSync(path.join(folder, '.git/hooks/pre-push'));
  hook(server, 'pre-receive', 'echo "! [rejected] (non-fast-forward)" >&2; exit 1');
  assert.equal(await why(), 'rules');
  rmSync(path.join(server, 'hooks/pre-receive'));
  pushFromElsewhere(server, { 'c.txt': 'c\n' });
  assert.equal(await why(), 'behind');
  for (const [address, reason] of [['https://127.0.0.1:1/x.git', 'network'], [path.join(folder, '../nowhere'), 'no-server']]) {
    sh(folder, 'remote', 'set-url', 'origin', address!);
    assert.equal(await why(), reason);
  }
});

test('pushing over: only what was shown, only when both sides went on, never on the main branch', async () => {
  const { folder, server } = newProject();
  sh(folder, 'checkout', '-qb', 'work');
  commit(folder, 'one', { 'w.txt': '1\n' });
  await pushBranch(folder);
  const theirs = pushFromElsewhere(server, { 'w.txt': 'theirs\n' }, 'work');
  await fetchAll(folder);
  const behind = sh(folder, 'rev-parse', 'HEAD');
  await assert.rejects(pushOver(folder, { branch: 'work', mine: behind, theirs }), { code: 'not-parted' });
  const mine = commit(folder, 'two', { 'w.txt': '2\n' });
  await assert.rejects(pushOver(folder, { branch: 'work', mine: behind, theirs }), { code: 'moved' });

  const later = pushFromElsewhere(server, { 'w.txt': 'later\n' }, 'work');
  const stale = await pushOver(folder, { branch: 'work', mine, theirs });
  assert.equal(stale.state === 'refused' && stale.trouble.why, 'moved');
  assert.equal(sh(server, 'rev-parse', 'work'), later);
  await fetchAll(folder);
  assert.deepEqual(await pushOver(folder, { branch: 'work', mine, theirs: later }), { state: 'done', commit: mine });
  assert.equal(sh(server, 'rev-parse', 'work'), mine);

  sh(server, 'symbolic-ref', 'HEAD', 'refs/heads/work');
  const again = pushFromElsewhere(server, { 'w.txt': 'again\n' }, 'work');
  await fetchAll(folder);
  await assert.rejects(pushOver(folder, { branch: 'work', mine: commit(folder, 'three', { 'w.txt': '3\n' }), theirs: again }), { code: 'main-branch' });
});

test('the newest base: from the server, from here when that is ahead or both went on, and said when nobody answered', async () => {
  const { folder, server } = newProject();
  const theirs = pushFromElsewhere(server, { 'b.txt': 'b\n' });
  sh(folder, 'fetch', '-q', 'origin', 'main');
  const record = path.join(folder, '.git/FETCH_HEAD');
  const before = [readFileSync(record, 'utf8'), statSync(record).mtimeMs];
  let time = 0;
  const now = () => (time += 60_000);
  const fresh = async (options = {}) => {
    const { commit, from, trouble } = await freshest(folder, 'main', { now, wait: 600_000, ...options });
    return [commit, from, trouble === null || trouble === 'gone' ? trouble : trouble.why];
  };
  assert.deepEqual(await fresh(), [theirs, 'server', null]);
  const mine = commit(folder, 'mine', { 'c.txt': 'c\n' });
  assert.deepEqual(await fresh(), [mine, 'both', null]);
  const giveBack = replaceGit('case "$*" in *" fetch "*) sleep 2;; esac\nexec "$GIT" "$@"');
  try {
    assert.deepEqual(await fresh({ wait: 0 }), [mine, 'both', 'network']);
  } finally {
    giveBack();
  }
  sh(folder, 'remote', 'set-url', 'origin', path.join(folder, '../nowhere'));
  assert.deepEqual(await fresh(), [mine, 'both', 'no-server']);
  assert.deepEqual([readFileSync(record, 'utf8'), statSync(record).mtimeMs], before);
  sh(folder, 'remote', 'set-url', 'origin', server);
  sh(folder, 'checkout', '-qb', 'aside');
  sh(folder, 'push', '-q', '-u', 'origin', 'aside');
  sh(server, 'branch', '-D', 'aside');
  const gone = await freshest(folder, 'aside', { now });
  assert.deepEqual([gone.commit, gone.from, gone.trouble], [mine, 'here', 'gone']);
});
