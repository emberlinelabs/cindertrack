// The work of a chat in a folder of its own whose agent opened no goal comes home by the same road as one that has a goal.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, type TestContext } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import { ChatHomeSchema, type Landing } from '../../../protocol/goals.ts';
import { newId } from '../../../protocol/ids.ts';
import { message, until } from '../../chats/tests/world.ts';
import { commit, put, read, sh } from '../../git/tests/repositories.ts';
import { began, person, ready, works } from './ready.ts';

async function begin(t: TestContext, landing: Partial<Landing> = { how: 'commit' }, ownFolder = true, does = 'echo goal > a.txt; echo new > new.txt', more: Record<string, Step[]> = {}) {
  const its = await ready(t, { work: works(does), ...more }, landing, ownFolder);
  const { w, chatId } = its;
  const home = async () => ChatHomeSchema.parse(await w.core.home.of(chatId));
  const ways = async () => (await home()).ways.map(({ lands }) => lands.key);
  const bring = async (at = 0, goalId = newId()) => {
    const { how, lands } = (await home()).ways[at]!;
    const press = { type: 'goal-home', goalId, chatId, how, seen: lands.seen } as const;
    await w.act(press);
    return { goalId, press };
  };
  return { ...its, home, ways, bring };
}

test('a chat in a folder of its own without a goal is merged into the branch it came from, with what nobody committed, and its folder goes', async (t) => {
  const { w, folder, server, chatId, worktree, home, bring, settled, said } = await begin(t);
  const [merge, request] = (await home()).ways;
  assert.deepEqual([merge!.how, merge!.lands.key, merge!.lands.values.into], ['merge', 'land.merge', 'main']);
  assert.match(merge!.lands.text, /main/);
  assert.deepEqual([request!.how, request!.lands.key], ['pull-request', 'land.pull-request']);
  const before = sh(server, 'rev-parse', 'main');
  const { goalId, press } = await bring();
  // Pressed twice it is one landing.
  await w.act(press);
  assert.equal((await settled(goalId)).state, 'done');
  assert.deepEqual([read(folder, 'a.txt'), read(folder, 'new.txt'), sh(folder, 'log', '-1', '--format=%s', 'main')], ['goal\n', 'new\n', 'work']);
  assert.equal(sh(server, 'rev-parse', 'main'), before, 'nothing is pushed where the project does not');
  assert.deepEqual([fs.existsSync(worktree), w.chat(chatId).folder, w.chat(chatId).branch], [false, folder, null]);
  assert.equal(said().filter((text) => text.startsWith('Landed in main')).length, 1);
  assert.deepEqual((await home()).ways, [], 'there is nothing left to bring');
});

test('where the project pushes, it is merged and pushed; what was committed in the folder counts from where it was cut', async (t) => {
  const { w, folder, server, worktree, ways, bring, settled } = await begin(t, { how: 'merge-push' });
  commit(worktree, 'by hand', { 'c.txt': 'c\n' });
  commit(folder, 'here', { 'here.txt': 'here\n' });
  assert.equal((await ways())[0], 'land.merge-push.others');
  const { goalId } = await bring();
  assert.equal((await settled(goalId)).state, 'done');
  assert.equal(sh(server, 'rev-parse', 'main'), sh(folder, 'rev-parse', 'main'));
  assert.deepEqual((await w.core.goal(goalId))!.files.map(({ path }) => path).sort(), ['a.txt', 'c.txt', 'new.txt']);
});

test('nothing is offered in the project’s own folder, while a goal is open, or where nothing changed', async (t) => {
  const shared = await begin(t, undefined, false);
  assert.deepEqual(await shared.ways(), []);
  const idle = await begin(t, undefined, true, 'true');
  assert.deepEqual(await idle.ways(), []);
  const withGoal = await begin(t);
  assert.equal((await withGoal.ways()).length, 2);
  await withGoal.goal();
  assert.deepEqual(await withGoal.ways(), []);
});

test('what changed since it was seen is not merged, nor what an agent works on now; a conflict is asked about as with any goal', async (t) => {
  const { w, folder, chatId, worktree, home, bring, settled } = await begin(t);
  const { how, lands } = (await home()).ways[0]!;
  put(worktree, 'late.txt', 'late\n');
  await assert.rejects(w.act({ type: 'goal-home', goalId: newId(), chatId, how, seen: lands.seen }), { code: 'goal-moved' });
  assert.deepEqual(w.core.goals.lines(), [], 'a press that was refused leaves no goal behind');
  commit(folder, 'here', { 'a.txt': 'here\n' });
  const { goalId } = await bring();
  const { state, question } = await settled(goalId);
  assert.equal(state, 'needs-you');
  assert.match(question!.text, /main changed the same places: a\.txt/);
});

test('it is refused while the agent is at work', async (t) => {
  const { w, chatId, home } = await begin(t, undefined, true, undefined, { wait: [began, person, { step: 'await', command: 'fold' }] });
  const { how, lands } = (await home()).ways[0]!;
  await w.act({ type: 'send', chatId, message: message('wait') });
  await until('it works', () => w.chat(chatId).turnId);
  await assert.rejects(w.act({ type: 'goal-home', goalId: newId(), chatId, how, seen: lands.seen }), { code: 'busy' });
});
