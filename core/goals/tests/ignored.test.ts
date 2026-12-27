import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { put, read } from '../../git/tests/repositories.ts';
import { began, over, person, ready, works } from './ready.ts';

const rules = { '.gitignore': 'results/\n.env.local\nnode_modules/\n' };
/** A goal ready to land that made files Git ignores, beside its change. */
async function made(t: TestContext) {
  const world = await ready(t, { work: works(`echo goal > a.txt; mkdir -p results node_modules/x; echo '6 hours' > results/out.csv; echo KEY=1 > .env.local; echo x > node_modules/x/index.js`) }, {}, true, rules);
  const goalId = await world.goal();
  await world.prove(goalId);
  return { ...world, goalId };
}

test('ignored files of a goal are named before its worktree goes, and keep it', async (t) => {
  const { w, folder, goalId, land, worktree, said } = await made(t);
  const { ignored } = (await w.core.goal(goalId))!;
  assert.deepEqual([ignored!.files, ignored!.more, ignored!.again.map(({ path: name }) => name)], [['.env.local', 'results/out.csv'], 0, ['node_modules']]);
  assert.ok(ignored!.again[0]!.bytes! > 0);
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual([read(folder, 'a.txt'), read(worktree, 'results/out.csv'), read(worktree, '.env.local')], ['goal\n', '6 hours\n', 'KEY=1\n']);
  assert.match(said().at(-1)!, /^Its folder stays, because something would be lost: \.env\.local and results\/out\.csv\./);
  assert.equal(fs.existsSync(path.join(folder, 'results')), false);
});

test('the person wants them brought over: they are in the project, the worktree goes, and what went with it is said', async (t) => {
  const { w, folder, goalId, press, settled, worktree, said } = await made(t);
  await press(goalId, { bring: true });
  assert.equal((await settled(goalId)).state, 'done');
  assert.deepEqual([read(folder, 'results/out.csv'), read(folder, '.env.local'), fs.existsSync(worktree)], ['6 hours\n', 'KEY=1\n', false]);
  assert.match(said().at(-1)!, /are in your project's folder now: \.env\.local and results\/out\.csv\. The folder of the goal is gone, and with it what can be made again: node_modules \([\d.]+ MB\)\.$/);
  const { worktree: end } = (await w.core.goal(goalId))!.landed!.what;
  assert.deepEqual(end?.state === 'gone' && end.brought, ['.env.local', 'results/out.csv']);
});

test('one that is there already in another version is not written over: it keeps the worktree', async (t) => {
  const { folder, goalId, press, settled, worktree, said } = await made(t);
  put(folder, '.env.local', 'KEY=mine\n');
  await press(goalId, { bring: true });
  assert.equal((await settled(goalId)).state, 'done');
  assert.deepEqual([read(folder, '.env.local'), read(folder, 'results/out.csv'), read(worktree, '.env.local')], ['KEY=mine\n', '6 hours\n', 'KEY=1\n']);
  assert.match(said().at(-1)!, /would be lost: \.env\.local\. /);
});

test('only what can be made again does not keep a worktree', async (t) => {
  const { goal, prove, land, worktree, said } = await ready(t, { work: works('echo goal > a.txt; mkdir -p node_modules; echo x > node_modules/x') }, {}, true, rules);
  const goalId = await goal();
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(fs.existsSync(worktree), false);
  assert.match(said().at(-1)!, /made again: node_modules/);
});

test('what an agent wrote by hand into a folder that tools make is named, and stays', async (t) => {
  const { w, goal, prove, land, worktree, said } = await ready(t, { work: [began, person, over], more: works('echo goal > a.txt; mkdir -p node_modules/x; echo patched > node_modules/x/index.js', 'a.txt', 'node_modules/x/index.js') }, {}, true, rules);
  const goalId = await goal();
  const { leadChatId } = w.core.goals.lines([goalId])[0]!;
  await w.send(leadChatId, 'more');
  await w.turns(leadChatId, 2);
  await prove(goalId);
  assert.deepEqual((await w.core.goal(goalId))!.ignored!.files, ['node_modules/x/index.js']);
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(read(worktree, 'node_modules/x/index.js'), 'patched\n');
  assert.match(said().at(-1)!, /would be lost: node_modules\/x\/index\.js\./);
});
