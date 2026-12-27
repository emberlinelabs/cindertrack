import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Landing } from '../../../protocol/goals.ts';
import { commit, hook, newFolder, newProject, newRepository, pushFromElsewhere, put, read, replaceGit, sh } from '../../git/tests/repositories.ts';
import { type Landed, land, type NotLanded, type Result, resumeLanding, routeOf, sentence } from '../land.ts';
import { at, inPlace, mergePush, newGoal, newProjectWithGoal, newTools, status } from './landing.ts';

const order = (landing: Landing = mergePush) => ({ landing, message: 'fix: the goal\n\nwhy' });
function landed(result: Result): Landed {
  assert.equal(result.state, 'landed', JSON.stringify(result));
  return result as Landed;
}
function stuck(result: Result): NotLanded {
  assert.equal(result.state, 'stuck', JSON.stringify(result));
  return result as NotLanded;
}

test('commit without push', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  const base = at(folder, 'main');
  put(goal.folder, 'new.txt', 'x');
  const result = landed(await land(goal, order({ how: 'commit', into: null, after: 'build' }), newTools().tools));
  assert.deepEqual(result, { state: 'landed', how: 'commit', commit: at(goal.folder, 'HEAD'), commits: 1, leftOut: [], branch: goal.branch, into: null, server: null, here: null, after: null, worktree: null, request: null });
  assert.equal(sh(goal.folder, 'log', '-1', '--format=%B').trim(), 'fix: the goal\n\nwhy');
  assert.deepEqual([at(folder, 'main'), at(server, 'main'), sh(server, 'branch')], [base, base, '* main']);
  assert.ok(existsSync(goal.folder));
});

test('an agent that committed by itself is not named in what lands, unless the person wants it', async () => {
  const credit = 'Co-Authored-By: Claude <noreply@anthropic.com>';
  const said = `mine\n\nCo-authored-by: Eve <eve@example.com>\n${credit}`;
  for (const credits of [false, true]) {
    const { folder, server, goal } = await newProjectWithGoal();
    commit(goal.folder, said, { 'new.txt': 'x' });
    put(goal.folder, 'more.txt', 'y');
    const result = landed(await land({ ...goal, credits }, { landing: mergePush, message: `the goal\n\n${credit}` }, newTools().tools));
    assert.equal(at(server, 'main'), result.commit);
    assert.equal(sh(folder, 'log', '--format=%B', '-2', 'main').trim(), `the goal\n\n${credits ? said : said.replace(`\n${credit}`, '')}`);
  }
});

test('merge into the branch, push, then the command after it, and the worktree goes', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const tools = newTools();
  const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), tools.tools));
  assert.deepEqual([at(folder, 'main'), at(server, 'main')], [result.commit, result.commit]);
  assert.equal(read(folder, 'new.txt'), 'x');
  assert.deepEqual([result.into, result.server, result.here, result.after, result.worktree], ['main', 'origin/main', { state: 'up', folder }, { state: 'ok', said: 'built' }, { state: 'gone' }]);
  assert.deepEqual([tools.tested, tools.ran], [[], [`make in ${folder}`]], 'nothing was merged in: the proof of the goal still holds');
  assert.equal(existsSync(goal.folder), false);
  assert.equal(sh(folder, 'branch', '--format=%(refname:short)'), 'main');
});

test('a merge without a push: the branch here has it, the server hears nothing, and the worktree goes unless another goal works in it', async () => {
  const merge: Landing = { how: 'merge', into: null, after: null };
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const base = at(server, 'main');
  commit(folder, 'mine, never pushed', { 'mine.txt': 'mine' });
  assert.deepEqual(sentence(await routeOf(goal, merge)), { key: 'land.merge', values: { branch: goal.branch, into: 'main' } });
  const tools = newTools();
  const result = landed(await land(goal, order(merge), tools.tools));
  assert.deepEqual([result.how, result.into, result.server, result.worktree, at(folder, 'main'), at(server, 'main')], ['merge', 'main', null, { state: 'gone' }, result.commit, base]);
  assert.deepEqual([read(folder, 'new.txt'), existsSync(goal.folder), tools.tested.length], ['x', false, 1]);

  const shared = await newGoal(folder, 'Two', { isShared: true });
  put(shared.folder, 'two.txt', 'x');
  assert.deepEqual([landed(await land(shared, order(merge), newTools().tools)).worktree, existsSync(shared.folder)], [null, true]);

  // In the project's own folder there is nothing to merge, and with no such branch here nothing to merge into.
  sh(folder, 'checkout', '-q', '-b', 'other');
  put(folder, 'b.txt', 'x');
  assert.deepEqual(sentence(await routeOf(inPlace(folder, ['b.txt']), merge)), { key: 'land.commit', values: { branch: 'other' } });
  assert.equal(sentence(await routeOf(inPlace(folder, ['b.txt']), { ...merge, into: 'main' })).key, 'land.merge');
  for (const from of [null, 'only-there']) assert.equal(sentence(await routeOf({ ...shared, from }, merge)).key, 'land.commit');
});

test('the base moved: merged in and the tests run again', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const there = pushFromElsewhere(server, { 'there.txt': 'there' });
  const here = commit(folder, 'here, not pushed', { 'here.txt': 'here' });
  const seen: string[] = [];
  const tools = newTools({ test: async (place) => (seen.push(read(place, 'there.txt') + read(place, 'here.txt') + read(place, 'new.txt')), { ok: true, said: '' }) });
  const result = landed(await land(goal, order(), tools.tools));
  assert.deepEqual(seen, ['therehere' + 'x']);
  assert.deepEqual([at(folder, 'main'), at(server, 'main')], [result.commit, result.commit]);
  for (const id of [there, here]) sh(folder, 'merge-base', '--is-ancestor', id, 'main');
  assert.equal(status(folder), '');
});

test('the tests are red after the merge: nothing is pushed, both branches of the person stay', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const there = pushFromElsewhere(server, { 'there.txt': 'there' });
  const base = at(folder, 'main');
  const result = stuck(await land(goal, order(), newTools({ test: async () => ({ ok: false, said: '1 failed' }) }).tools));
  assert.ok(result.kind === 'tests' && result.said === '1 failed' && result.at === 'test');
  assert.deepEqual([at(folder, 'main'), at(server, 'main')], [base, there]);
  assert.equal(sh(goal.folder, 'log', '-1', '--format=%P'), `${result.commit} ${there}`, 'the merge stays for whoever repairs it');

  const again = stuck(await land(goal, order(), newTools({ test: async () => ({ ok: false, said: 'still' }) }).tools));
  assert.ok(again.kind === 'tests' && again.said === 'still', 'pressing again does not get past them');
  assert.equal(at(server, 'main'), there);
});

test('a conflict leaves both branches as they were and asks', async () => {
  const { folder, server, goal } = await newProjectWithGoal({ 'café a.txt': 'one\n' });
  put(goal.folder, 'café a.txt', 'goal\n');
  const there = pushFromElsewhere(server, { 'café a.txt': 'there\n' });
  const base = at(folder, 'main');
  const result = stuck(await land(goal, order(), newTools().tools));
  assert.deepEqual(result, { kind: 'conflict', files: ['café a.txt'], with: 'origin/main', state: 'stuck', at: 'merge', commit: at(goal.folder, 'HEAD') });
  assert.deepEqual([at(folder, 'main'), at(server, 'main'), status(goal.folder)], [base, there, '']);
  assert.equal(read(goal.folder, 'café a.txt'), 'goal\n');
});

test("uncommitted work in the person's checkout is untouched and named", async () => {
  const { folder, server, goal } = await newProjectWithGoal({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const base = at(folder, 'main');
  put(goal.folder, 'a.txt', 'goal\n');
  put(folder, 'a.txt', 'mine\n');
  put(folder, 'b.txt', 'mine\n');
  sh(folder, 'add', 'b.txt');
  const before = status(folder);
  const tools = newTools();
  const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), tools.tools));
  assert.deepEqual(result.here, { state: 'left', folder, why: 'open', files: ['a.txt'], said: '' });
  assert.equal(at(server, 'main'), result.commit);
  assert.deepEqual([at(folder, 'main'), status(folder), read(folder, 'a.txt')], [base, before, 'mine\n']);
  assert.deepEqual([result.after, tools.ran], [{ state: 'skipped' }, []], 'the old state is not built');
  assert.deepEqual(result.worktree, { state: 'gone' }, 'the server has its commits');

  const { goal: second, folder: other } = await newProjectWithGoal();
  sh(other, 'remote', 'remove', 'origin');
  put(second.folder, 'a.txt', 'goal\n');
  put(other, 'a.txt', 'mine\n');
  const alone = stuck(await land(second, order(), newTools().tools));
  assert.ok(alone.kind === 'dirty' && alone.why === 'open' && alone.folder === other, 'without a server there is no other way');
  assert.equal(read(other, 'a.txt'), 'mine\n');
});

test('a push refused by the server leaves the merge and says so', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const there = pushFromElsewhere(server, { 'there.txt': 'there' });
  const base = at(folder, 'main');
  hook(server, 'pre-receive', 'echo "main is protected" >&2; exit 1');
  const result = stuck(await land(goal, order(), newTools().tools));
  assert.ok(result.kind === 'refused' && /main is protected/.test(result.said));
  assert.equal(sh(goal.folder, 'log', '-1', '--format=%P').split(' ')[1], there);
  assert.deepEqual([at(folder, 'main'), at(server, 'main')], [base, there]);
  rmSync(path.join(server, 'hooks/pre-receive'));
  const tools = newTools();
  const again = landed(await land(goal, order(), tools.tools));
  assert.equal(at(server, 'main'), again.commit);
});

test('the server moves on while it is pushed to: at most three rounds', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  let moves = 1;
  const tools = newTools({ test: async () => (moves < 3 && pushFromElsewhere(server, { [`${++moves}.txt`]: 'x' }), { ok: true, said: '' }) });
  pushFromElsewhere(server, { '1.txt': 'x' });
  const result = landed(await land(goal, order(), tools.tools));
  assert.equal(at(server, 'main'), result.commit);
  assert.equal(at(folder, 'main'), result.commit);
  assert.equal(sh(server, 'ls-tree', '--name-only', 'main'), '1.txt\n2.txt\n3.txt\na.txt\nnew.txt');

  const other = await newProjectWithGoal();
  put(other.goal.folder, 'new.txt', 'x');
  let count = 0;
  const always = newTools({ test: async () => (pushFromElsewhere(other.server, { [`${++count}.txt`]: 'x' }), { ok: true, said: '' }) });
  pushFromElsewhere(other.server, { '0.txt': 'x' });
  assert.equal(stuck(await land(other.goal, order(), always.tools)).kind, 'refused');
  assert.equal(count, 3);
});

test('a second press while it lands does nothing, and gets the same end', async () => {
  const { folder, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const tools = newTools();
  const [one, two] = [land(goal, order(), tools.tools), land(goal, order(), tools.tools)];
  assert.equal(await one, await two);
  assert.equal(tools.notes.filter((note) => note.step === 'commit').length, 1);
  assert.equal(sh(folder, 'rev-list', '--count', 'main'), '2');
});

test('two goals land into the same branch at the same moment, with a server and without', async () => {
  for (const hasServer of [true, false]) {
    const { folder, server } = newProject();
    if (!hasServer) sh(folder, 'remote', 'remove', 'origin');
    const goals = await Promise.all(['one', 'two', 'three'].map((title) => newGoal(folder, title)));
    for (const goal of goals) put(goal.folder, `${goal.title}.txt`, goal.title);
    const results = await Promise.all(goals.map((goal) => land(goal, { landing: mergePush, message: goal.title }, newTools().tools)));
    results.forEach(landed);
    assert.equal(sh(folder, 'ls-tree', '--name-only', 'main'), 'a.txt\none.txt\nthree.txt\ntwo.txt');
    if (hasServer) assert.equal(at(folder, 'main'), at(server, 'main'));
    assert.deepEqual([status(folder), sh(folder, 'branch', '--format=%(refname:short)')], ['', 'main']);
    assert.equal(sh(folder, 'log', '--no-merges', '--format=%s', 'main').split('\n').sort().join(), 'first,one,three,two');
  }
});

test('the worktree goes only when its commits are in the branch and nothing is left in it', async () => {
  const { goal } = await newProjectWithGoal({ 'a.txt': 'one\n' });
  put(goal.folder, 'new.txt', 'x');
  const restore = replaceGit('case "$*" in *" push "*) echo left > left.txt;; esac; exec "$GIT" "$@"');
  try {
    const { worktree } = landed(await land(goal, order(), newTools().tools));
    assert.ok(worktree?.state === 'kept');
    assert.deepEqual(worktree.loss?.files, ['left.txt']);
  } finally {
    restore();
  }
  assert.equal(read(goal.folder, 'left.txt'), 'left\n');
});

test('the command after it fails: told, and the landing stands', async () => {
  const { server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), newTools({ run: async () => Promise.reject(new Error('no make')) }).tools));
  assert.deepEqual(result.after, { state: 'failed', said: 'Error: no make' });
  assert.equal(at(server, 'main'), result.commit);
  assert.deepEqual(result.worktree, { state: 'gone' });
});

test("in the person's own checkout: only the goal's files, and the rest stays as it was", async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const goal = inPlace(folder, ['a.txt', 'new.txt']);
  put(folder, 'a.txt', 'goal\n');
  put(folder, 'new.txt', 'goal\n');
  put(folder, 'b.txt', 'mine\n');
  sh(folder, 'add', 'b.txt');
  put(folder, 'mine.txt', 'mine\n');
  const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), newTools().tools));
  assert.equal(at(server, 'main'), result.commit);
  assert.equal(status(folder), 'M  b.txt\n?? mine.txt');
  assert.deepEqual([result.worktree, result.after?.state], [null, 'ok']);
  assert.ok(existsSync(folder));

  // The server moved, and a merge here could touch what is uncommitted.
  const there = pushFromElsewhere(server, { 'there.txt': 'x' });
  put(folder, 'a.txt', 'goal again\n');
  const next = stuck(await land(inPlace(folder, ['a.txt']), order(), newTools().tools));
  assert.ok(next.kind === 'dirty' && next.why === 'open');
  assert.deepEqual(next.files, ['b.txt']);
  assert.equal(at(server, 'main'), there);
  assert.equal(at(folder, 'HEAD'), next.commit);
  assert.equal(status(folder), 'M  b.txt\n?? mine.txt');
});

test('a branch on the server only, one nobody has, one with a name that is none', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  sh(folder, 'push', '-q', 'origin', 'main:release');
  put(goal.folder, 'new.txt', 'x');
  const base = at(folder, 'main');
  for (const into of ['nowhere', 'a..b', '--force']) {
    const none = stuck(await land(goal, order({ ...mergePush, into }), newTools().tools));
    assert.deepEqual([none.kind, 'what' in none && none.what, 'name' in none && none.name], ['gone', 'into', into]);
  }
  const result = landed(await land(goal, order({ ...mergePush, into: 'release' }), newTools().tools));
  assert.deepEqual([at(server, 'release'), at(folder, 'main'), at(server, 'main')], [result.commit, base, base]);
  assert.deepEqual(result.here, { state: 'none' });
});

test('the base branch was renamed on the server, or here', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  sh(server, 'branch', '-m', 'main', 'trunk');
  const result = stuck(await land(goal, order(), newTools().tools));
  assert.deepEqual(['what' in result && result.what, 'name' in result && result.name], ['into', 'origin/main']);
  assert.equal(sh(server, 'branch', '--format=%(refname:short)'), 'trunk');
  sh(server, 'branch', '-m', 'trunk', 'main');
  sh(folder, 'branch', '-m', 'main', 'mine');
  const later = landed(await land(goal, order(), newTools().tools));
  assert.deepEqual([later.here, at(server, 'main')], [{ state: 'none' }, later.commit]);
});

test('what stands in the way is said by its kind', async () => {
  const cases: [string, (project: { folder: string; server: string; goal: { folder: string } }) => void, object][] = [
    ['a hook of the commit', ({ folder }) => hook(folder, 'pre-commit', 'echo lint >&2; exit 1'), { kind: 'hook', hook: 'commit', at: 'commit' }],
    ['a hook of the push', ({ folder }) => hook(folder, 'pre-push', 'echo red >&2; exit 1'), { kind: 'hook', hook: 'push', at: 'push' }],
    ['the folder is gone', ({ goal }) => rmSync(goal.folder, { recursive: true }), { kind: 'gone', what: 'folder', at: 'commit' }],
    ['no branch', ({ goal }) => sh(goal.folder, 'checkout', '-q', '--detach'), { kind: 'gone', what: 'branch', at: 'commit' }],
    ['no network', ({ server }) => renameSync(server, `${server}.away`), { kind: 'git', at: 'look' }],
    ['a file too large', ({ goal }) => (writeFileSync(path.join(goal.folder, 'big'), ''), truncateSync(path.join(goal.folder, 'big'), 51 * 1024 * 1024)), { kind: 'dirty', why: 'large', files: ['big'] }],
    ['a merge going on', ({ goal }) => writeFileSync(path.join(sh(goal.folder, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), `${at(goal.folder, 'HEAD')}\n`), { kind: 'dirty', why: 'busy', files: ['merge'] }],
  ];
  for (const [name, change, wanted] of cases) {
    const project = await newProjectWithGoal();
    const base = at(project.folder, 'main');
    put(project.goal.folder, 'new.txt', 'x');
    change(project);
    const result = stuck(await land(project.goal, order(), newTools().tools));
    assert.deepEqual({ ...result, ...wanted }, result, name);
    assert.equal(at(project.folder, 'main'), base, name);
  }
});

test('nothing to land: nothing is made up', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  const base = at(folder, 'main');
  const tools = newTools();
  const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), tools.tools));
  assert.deepEqual([result.commits, result.worktree, tools.ran], [0, { state: 'gone' }, []]);
  assert.deepEqual([at(folder, 'main'), at(server, 'main')], [base, base]);
});

test('a submodule nobody opened in the worktree does not stand in the way', async () => {
  const { folder, server } = newProject();
  sh(folder, 'submodule', 'add', '-q', newProject().server, 'part');
  commit(folder, 'with a part');
  sh(folder, 'push', '-q');
  const goal = await newGoal(folder);
  put(goal.folder, 'new.txt', 'x');
  const result = landed(await land(goal, order(), newTools().tools));
  assert.deepEqual([at(server, 'main'), result.worktree, status(folder)], [result.commit, { state: 'gone' }, '']);
  assert.ok(existsSync(path.join(folder, 'part/a.txt')));
});

test('a repository before its first commit', async () => {
  const folder = newFolder();
  sh(folder, 'init', '-q');
  put(folder, 'goal.txt', 'x');
  put(folder, 'mine.txt', 'mine');
  const result = landed(await land({ id: 'first', title: 'First', folder, branch: null, base: null, from: null, files: ['goal.txt'] }, order(), newTools().tools));
  assert.deepEqual([result.commits, result.server, status(folder)], [1, null, '?? mine.txt']);
});

test('a request: the branch is pushed, the address is given, the worktree stays', async () => {
  const request: Landing = { how: 'pull-request', into: null, after: 'make' };
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  hook(server, 'post-receive', 'echo "Open it here: https://git.example.com/new?from=x" >&2');
  const base = at(server, 'main');
  const bin = newFolder('bin');
  const before = process.env.PATH;
  const gh = (script: string) => writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${before}`;
  try {
    gh('exit 4');
    const result = landed(await land(goal, order(request), newTools().tools));
    assert.deepEqual(result.request, { opened: false, address: 'https://git.example.com/new?from=x' });
    assert.deepEqual([at(server, goal.branch!), at(server, 'main'), at(folder, 'main')], [result.commit, base, base]);
    assert.ok(existsSync(goal.folder));

    // On the branch it goes into, in the person's checkout: the server gets a branch for it.
    gh('echo "$*" > "$0.asked"; echo https://github.com/me/x/pull/1');
    put(folder, 'b.txt', 'x');
    const own = landed(await land(inPlace(folder, ['b.txt']), order(request), newTools().tools));
    assert.deepEqual(own.request, { opened: true, address: 'https://github.com/me/x/pull/1' });
    const [, name] = read(bin, 'gh.asked').match(/--head (bugfix\/fix-a-bug-[a-z0-9]{4}) --base main --title fix: the goal/)!;
    assert.deepEqual([at(server, name!), at(server, 'main')], [own.commit, base]);
  } finally {
    process.env.PATH = before;
  }
});

test('the text over the button is made from the same values that are carried out', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const landing: Landing = { ...mergePush, after: 'npm run build' };
  const said = async (how: Landing) => sentence(await routeOf(goal, how));
  const { branch } = goal;
  const values = { branch, into: 'main', server: 'origin/main' };
  assert.deepEqual(await said({ ...landing, how: 'commit' }), { key: 'land.commit', values: { branch } });
  assert.deepEqual(await said({ ...landing, how: 'pull-request' }), { key: 'land.pull-request', values });
  assert.deepEqual(await said(landing), { key: 'land.merge-push.after', values: { ...values, after: 'npm run build' } });
  commit(folder, 'mine, never pushed');
  assert.deepEqual(await said(mergePush), { key: 'land.merge-push.others', values: { ...values, others: 1 } });
  const tools = newTools();
  const result = landed(await land(goal, order(landing), tools.tools));
  assert.deepEqual([result.branch, result.into, result.server, tools.ran], [branch, 'main', 'origin/main', [`npm run build in ${folder}`]]);
  assert.deepEqual(tools.notes[0]!.route, tools.notes.at(-1)!.route);
  assert.equal(sh(server, 'rev-list', '--count', 'main'), '4', 'first, mine, the goal, the merge');

  const alone = newRepository();
  const { key } = sentence(await routeOf(await newGoal(alone), mergePush));
  assert.equal(key, 'land.merge', 'no server: no word of a push');
});

test('a landing that is over is not done again', async () => {
  const { server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const tools = newTools();
  const result = await land(goal, order(), tools.tools);
  const before = at(server, 'main');
  assert.deepEqual(await resumeLanding(tools.notes, tools.tools), result);
  assert.equal(at(server, 'main'), before);
});

test("in the person's checkout, what they do while it lands is not sent along", async () => {
  const start = async () => {
    const { folder, server } = newProject({ 'a.txt': 'one\n' });
    const goal = inPlace(folder, ['a.txt']);
    sh(folder, 'branch', 'private');
    sh(folder, 'checkout', '-q', 'private');
    const secret = commit(folder, 'private', { 'private.txt': 'x' });
    sh(folder, 'checkout', '-q', 'main');
    put(folder, 'a.txt', 'goal\n');
    pushFromElsewhere(server, { 'there.txt': 'x' });
    return { folder, server, goal, secret };
  };
  const one = await start();
  const switched = stuck(await land(one.goal, order(), newTools({ test: async () => (sh(one.folder, 'checkout', '-q', 'private'), { ok: true, said: '' }) }).tools));
  assert.deepEqual(['what' in switched && switched.what, 'name' in switched && switched.name], ['branch', 'main']);
  assert.throws(() => sh(one.server, 'cat-file', '-e', one.secret), 'nothing of the other branch is on the server');
  assert.equal(at(one.folder, 'private'), one.secret);

  const two = newProject({ 'a.txt': 'one\n' });
  const goal = inPlace(two.folder, ['a.txt']);
  put(two.folder, 'a.txt', 'goal\n');
  const tools = newTools();
  const note = async (now: Parameters<typeof tools.tools.note>[0]) => {
    if (now.step === 'look') commit(two.folder, 'mine, meanwhile', { 'mine.txt': 'x' });
    await tools.tools.note(now);
  };
  const result = landed(await land(goal, order(), { ...tools.tools, note }));
  assert.equal(at(two.server, 'main'), result.commit);
  assert.equal(at(two.folder, 'main^'), result.commit);
});

test('a goal said to have a worktree that is the main checkout: refused before anything is committed', async () => {
  const { folder } = newProject();
  put(folder, 'mine.txt', 'mine');
  const base = at(folder, 'main');
  assert.equal(stuck(await land({ ...inPlace(folder, []), branch: 'main' }, order(), newTools().tools)).kind, 'git');
  assert.deepEqual([at(folder, 'main'), status(folder)], [base, '?? mine.txt']);
});

test('once the server has it, it is landed, whatever fails on this machine after that', async () => {
  const { folder, server, goal } = await newProjectWithGoal();
  put(goal.folder, 'new.txt', 'x');
  const base = at(folder, 'main');
  const restore = replaceGit('case "$*" in *" worktree list "*) echo "disk error" >&2; exit 128;; esac; exec "$GIT" "$@"');
  try {
    const result = landed(await land(goal, order({ ...mergePush, after: 'make' }), newTools().tools));
    assert.deepEqual([at(server, 'main'), result.server], [result.commit, 'origin/main']);
    assert.deepEqual(result.here, { state: 'left', folder: null, why: 'git', files: [], said: 'disk error' });
    assert.ok(result.worktree?.state === 'kept' && /disk error/.test(result.worktree.said));
    assert.deepEqual(result.after, { state: 'skipped' });
  } finally {
    restore();
  }
  assert.deepEqual([at(folder, 'main'), existsSync(goal.folder)], [base, true]);
});
