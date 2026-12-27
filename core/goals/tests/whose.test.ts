import assert from 'node:assert/strict';
import { test } from 'node:test';

import { commit, put, read, sh } from '../../git/tests/repositories.ts';
import { answer, began, over, person, ready, works } from './ready.ts';

const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall');
const onServer = (server: string) => sh(server, 'ls-tree', '-r', '--name-only', 'main').split('\n');
/** A goal in the person's own checkout that is about to be worked on. */
async function atWork(t: Parameters<typeof ready>[0], how: 'commit' | 'merge-push') {
  const world = await ready(t, { work: [began, person, over], more: works('echo goal > a.txt; echo made > made.txt', 'a.txt'), beside: works('echo beside > c.txt; echo beside >> a.txt', 'c.txt', 'a.txt') }, { how }, false);
  const goalId = await world.goal();
  const page = async () => (await world.w.core.goal(goalId))!;
  const more = async (turns = 2) => {
    await world.w.send(world.chatId, 'more');
    await world.w.turns(world.chatId, turns);
  };
  return { ...world, goalId, page, more };
}

test('in the person\'s own checkout a file nobody of the goal was seen to touch stands apart, and lands only on their word', async (t) => {
  const { folder, server, goalId, page, more, prove, land, said } = await atWork(t, 'merge-push');
  await more();
  put(folder, 'my-passwords.txt', 'hunter2\n');
  await prove(goalId);
  const { files, apart } = await page();
  assert.deepEqual([files.map(({ path }) => path), apart.map(({ path, by, before, committed, late }) => [path, by, before, committed, late])], [
    ['a.txt'], [['made.txt', [], false, false, false], ['my-passwords.txt', [], false, false, false]],
  ]);
  assert.equal((await land(goalId, 'made.txt')).state, 'done');
  assert.deepEqual(onServer(server), ['a.txt', 'b.txt', 'made.txt']);
  assert.equal(status(folder), '?? my-passwords.txt');
  assert.match(said().join('\n'), /These stayed as they are, because it is not known that they are this goal's: my-passwords\.txt\./);
  assert.deepEqual((await page()).files.map(({ path }) => path), ['a.txt', 'made.txt']);
});

test('a file that another chat changed too is not the goal\'s alone: it stands apart with that chat\'s name', async (t) => {
  const { w, folder, goalId, page, more, prove, land, said } = await atWork(t, 'commit');
  await more();
  const other = await w.begin('beside', { projectId: 'r' });
  await w.turns(other, 1);
  await prove(goalId);
  const { files, apart } = await page();
  assert.deepEqual([files, apart.map(({ path, by }) => [path, by])], [[], [['a.txt', ['beside']], ['c.txt', ['beside']], ['made.txt', []]]]);
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(sh(folder, 'log', '--format=%s'), 'first');
  assert.equal(said().at(-1), 'There was nothing to land: no file of this goal differs. These stayed as they are, because it is not known that they are this goal\'s: a.txt and made.txt.');
});

test('commits of the person that a push would take along are asked about, file by file', async (t) => {
  const { w, folder, server, goalId, page, more, prove, press, land } = await atWork(t, 'merge-push');
  put(folder, 'b.txt', 'in the making\n');
  commit(folder, 'mine, not yet for others', { 'draft.txt': 'x\n' });
  await more();
  await prove(goalId);
  assert.deepEqual((await page()).apart.map(({ path, committed }) => [path, committed]), [['b.txt', true], ['draft.txt', true], ['made.txt', false]]);
  await assert.rejects(press(goalId, { also: ['b.txt'] }), (error: Error & { code: string }) => error.code === 'goal-apart' && /along: draft\.txt\./.test(error.message));
  assert.deepEqual([onServer(server), sh(folder, 'log', '-1', '--format=%s')], [['a.txt', 'b.txt'], 'mine, not yet for others']);
  assert.equal(w.core.goals.lines([goalId])[0]!.state, 'ready');
  assert.equal((await land(goalId, 'b.txt', 'draft.txt')).state, 'done');
  assert.deepEqual(onServer(server), ['a.txt', 'b.txt', 'draft.txt']);
});

test('what was open in a file before the goal began does not go with it unasked', async (t) => {
  const { w, folder, chatId, prove, page, more, land, goalId: first, goal } = await atWork(t, 'commit');
  await w.act({ type: 'goal-drop', goalId: first });
  put(folder, 'a.txt', 'half a thought\n');
  put(folder, 'b.txt', 'another\n');
  const goalId = await goal();
  await more();
  await prove(goalId);
  const { files, apart } = (await w.core.goal(goalId))!;
  assert.deepEqual([files, apart.map(({ path, before }) => [path, before])], [[], [['a.txt', true], ['made.txt', false]]]);
  assert.equal((await land(goalId, 'a.txt')).state, 'done');
  assert.equal(status(folder), ' M b.txt\n?? made.txt');
  assert.deepEqual([read(folder, 'a.txt'), w.chat(chatId).folder, (await page()).state], ['goal\n', folder, 'dropped']);
});

test('in a worktree of the goal\'s own all is its own, also what only its commands made', async (t) => {
  const { w, server, goal, prove, land } = await ready(t, { work: works('echo goal > a.txt; echo made > made.txt') });
  const goalId = await goal();
  await prove(goalId);
  const { files, apart } = (await w.core.goal(goalId))!;
  assert.deepEqual([files.map(({ path }) => path), apart], [['a.txt', 'made.txt'], []]);
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual(onServer(server), ['a.txt', 'b.txt', 'made.txt']);
});
