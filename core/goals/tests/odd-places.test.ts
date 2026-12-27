import assert from 'node:assert/strict';
import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bringUp, mergeIn } from '../../git/merge.ts';
import { Stop } from '../../git/stuck.ts';
import { commit, newFolder, newProject, newRepository, pushFromElsewhere, put, read, sh } from '../../git/tests/repositories.ts';
import { land } from '../land.ts';
import { at, inPlace, mergePush, newGoal, newTools, status } from './landing.ts';

const order = { landing: mergePush, message: 'the goal' };
const isMac = process.platform === 'darwin';

test('an ignored file whose name differs only in case, or in how its letters are put together, is not written over', { skip: !isMac }, async () => {
  for (const [mine, theirs] of [['config.json', 'Config.json'], ['café.json'.normalize('NFC'), 'café.json'.normalize('NFD')]] as const) {
    const folder = newRepository({ '.gitignore': '*.json\n' });
    const other = path.join(newFolder(), 'other');
    sh(folder, 'worktree', 'add', '-q', '-b', 'other', other);
    // The commit holds the name as another system would write it.
    const blob = sh(folder, 'rev-parse', 'HEAD:.gitignore');
    sh(folder, '-c', 'core.precomposeunicode=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${theirs}`);
    sh(folder, 'commit', '-q', '-m', 'theirs');
    const tip = at(folder, 'HEAD');
    put(other, mine, 'mine\n');
    assert.equal((await bringUp(folder, 'other', tip, async () => {}, false)).state, 'left', theirs);
    assert.equal(read(other, mine), 'mine\n');
    commit(other, 'so it is a real merge', { 'x.txt': 'x' });
    await assert.rejects(mergeIn(other, 'other', tip, 'main', async () => {}, false), (error) => error instanceof Stop && error.stuck.kind === 'dirty');
    assert.equal(read(other, mine), 'mine\n');
  }
});

test('a file of the goal named in another case is committed all the same', { skip: !isMac }, async () => {
  const { folder } = newProject({ 'ReadMe.md': 'one\n' });
  put(folder, 'ReadMe.md', 'goal\n');
  assert.equal((await land(inPlace(folder, ['readme.md']), order, newTools().tools)).state, 'landed');
  assert.equal(status(folder), '');
});

test('files of the goal that Git ignores are not committed: they are named, and a worktree with them stays', async () => {
  const { folder } = newProject({ '.gitignore': '*.env\n', 'a.txt': 'one\n' });
  put(folder, 'a.txt', 'goal\n');
  put(folder, 'new.env', 'x');
  const own = await land(inPlace(folder, ['a.txt', 'new.env', 'deleted.txt']), order, newTools().tools);
  assert.deepEqual(own.state === 'landed' && own.leftOut, ['new.env']);

  const goal = await newGoal(folder, 'x', { files: ['b.txt', 'made.env'] });
  put(goal.folder, 'b.txt', 'goal\n');
  put(goal.folder, 'made.env', 'x');
  const result = await land(goal, order, newTools().tools);
  assert.ok(result.state === 'landed' && result.worktree?.state === 'kept');
  assert.deepEqual([result.leftOut, result.worktree.loss?.files], [['made.env'], ['made.env']]);
  assert.ok(existsSync(path.join(goal.folder, 'made.env')));
});

test('a signature that fails, or no name to commit with: nothing is changed, and Git\'s words are told', async () => {
  const failing: [string, string[][]][] = [
    ['sign', [['commit.gpgsign', 'true'], ['gpg.program', '/usr/bin/false']]],
    ['name', [['user.name', '']]],
  ];
  for (const [name, settings] of failing) {
    for (const moment of ['commit', 'merge']) {
      const { folder, server } = newProject();
      const goal = await newGoal(folder);
      put(goal.folder, 'new.txt', 'x');
      if (moment === 'merge') {
        commit(goal.folder, 'by the agent itself');
        pushFromElsewhere(server, { 'there.txt': 'x' });
      }
      const before = [at(goal.folder, 'HEAD'), at(folder, 'main'), at(server, 'main')];
      for (const setting of settings) sh(folder, 'config', ...setting);
      const result = await land(goal, order, newTools().tools);
      assert.ok(result.state === 'stuck' && result.kind === 'git' && result.at === moment && result.said, `${name} ${moment}: ${JSON.stringify(result)}`);
      assert.deepEqual([at(goal.folder, 'HEAD'), at(folder, 'main'), at(server, 'main')], before, `${name} ${moment}`);
      for (const [setting] of settings) sh(folder, 'config', '--unset', setting!);
      assert.equal((await land(goal, order, newTools().tools)).state, 'landed', `${name} ${moment}: after it is repaired`);
    }
  }
});

test('a project folder with a name of every kind', async () => {
  const { folder, server } = newProject({ 'a.txt': 'one\n' }, 'Café "of" mine\n$(x) *');
  const goal = await newGoal(folder);
  put(goal.folder, 'new.txt', 'x');
  commit(folder, 'here', { 'here.txt': 'x' });
  const result = await land(goal, { ...order, landing: { ...mergePush, after: 'make' } }, newTools().tools);
  assert.ok(result.state === 'landed' && result.worktree?.state === 'gone', JSON.stringify(result));
  assert.deepEqual(result.here, { state: 'up', folder });
  assert.equal(at(server, 'main'), result.commit);
});

test('a bare repository with worktrees around it, and one with other stores for commits and branches', async () => {
  const { folder, server } = newProject();
  const around = newFolder('around');
  sh(around, 'clone', '-q', '--bare', server, '.bare');
  sh(path.join(around, '.bare'), 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  sh(path.join(around, '.bare'), 'worktree', 'add', '-q', '../main', 'main');
  const checkout = path.join(around, 'main');
  const goal = await newGoal(checkout);
  put(goal.folder, 'new.txt', 'x');
  const result = await land(goal, order, newTools().tools);
  assert.ok(result.state === 'landed' && result.worktree?.state === 'gone', JSON.stringify(result));
  assert.deepEqual([at(server, 'main'), at(checkout, 'HEAD'), status(checkout)], [result.commit, result.commit, '']);
  assert.ok(existsSync(folder));

  const modern = newFolder('modern');
  sh(modern, 'init', '-q', '--object-format=sha256', '--ref-format=reftable');
  commit(modern, 'first', { 'a.txt': 'one\n' });
  const next = await newGoal(modern);
  put(next.folder, 'new.txt', 'x');
  commit(modern, 'here', { 'here.txt': 'x' });
  const landed = await land(next, order, newTools().tools);
  assert.ok(landed.state === 'landed' && landed.worktree?.state === 'gone', JSON.stringify(landed));
  assert.equal(read(modern, 'new.txt'), 'x');
});

test('the project folder was moved: said, and nothing is done in the wrong place', async () => {
  const { folder } = newProject();
  const goal = await newGoal(folder);
  put(goal.folder, 'new.txt', 'x');
  renameSync(folder, `${folder}-moved`);
  const result = await land(goal, order, newTools().tools);
  assert.deepEqual([result.state, 'what' in result && result.what, 'name' in result && result.name], ['stuck', 'folder', goal.folder], JSON.stringify(result));
  assert.equal(read(goal.folder, 'new.txt'), 'x');
});
