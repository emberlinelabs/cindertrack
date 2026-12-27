import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { Landing } from '../../../protocol/goals.ts';
import { newId } from '../../../protocol/ids.ts';
import { until } from '../../chats/tests/world.ts';
import { hook, newFolder, read, sh } from '../../git/tests/repositories.ts';
import { answer, began, over, person, ready, works } from './ready.ts';
import { agreeAll } from './agree.ts';

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const measuring: Step[] = [
  began, person,
  { type: 'act', itemId: 'b1', act: { kind: 'run', command: 'six hours of measuring' }, state: 'running' },
  { type: 'background', items: [{ id: 'bg', itemId: 'b1', kind: 'command', title: 'six hours of measuring', since: 1, canStop: true }] },
  { step: 'process', command: ['sleep', '3333'] },
  over,
];

test('background work of another chat in the same checkout: landing asks by its name, and never ends it', async (t) => {
  const { w, folder, goal, prove, land, state } = await ready(t, { work: [began, person, over], more: works('echo goal > a.txt', 'a.txt'), 'measure it': measuring }, { how: 'commit' }, false);
  const other = await w.begin('measure it', { projectId: 'r' });
  await w.turns(other, 1);
  const pid = await w.pidOf(other);
  const goalId = await goal();
  await w.send(state(goalId).leadChatId, 'more');
  await w.turns(state(goalId).leadChatId, 2);
  await prove(goalId);
  const { state: now, question } = await land(goalId);
  assert.deepEqual([now, question!.options], ['needs-you', ['Land anyway', 'Later']]);
  assert.match(question!.text, /“measure it” is at work in the same folder/);
  assert.equal(w.chat(state(goalId).leadChatId).runOver, false, 'nothing was begun');
  await answer(w, goalId, 'Later');
  assert.equal((await land(goalId)).state, 'needs-you', 'asked again, as long as it works');
  await answer(w, goalId, 'Land anyway');
  await until('it is landed', () => state(goalId).state === 'done');
  assert.equal(sh(folder, 'log', '-1', '--format=%s'), 'the goal');
  assert.deepEqual([w.chat(other).background.length, w.chat(other).runOver, isAlive(pid)], [1, false, true]);
});

test('a chat at rest in the same checkout is left as it is; what is written to it while the goal lands waits', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const { w, goal, prove, press, state } = await ready(t, { work: works('echo goal > a.txt', 'a.txt') }, { how: 'commit', after: null }, false);
  const other = await w.begin('hello', { projectId: 'r' });
  await w.turns(other, 1);
  const goalId = await goal();
  await prove(goalId);
  fs.writeFileSync(path.join(w.line(other).folder, '.git/hooks/pre-commit'), `#!/bin/sh\nwhile ! test -e '${go}'; do sleep 0.02; done\n`, { mode: 0o755 });
  await agreeAll(w.core);
  await press(goalId);
  await until('the commit', () => w.chat(state(goalId).leadChatId).runOver);
  await w.send(other, 'and now');
  assert.deepEqual([w.line(other).queue.length, w.chat(other).runOver], [1, false]);
  fs.writeFileSync(go, '');
  await until('it is landed', () => state(goalId).state === 'done');
  await until('the answer', () => w.said(other).at(-1) === 'and now');
  assert.equal(w.runs().length, 1, 'the runner it had');
});

test('another chat in the worktree of a goal: asked about while it works, moved out with it when it rests', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const script = { work: works('echo goal > a.txt', 'a.txt'), talk: [began, person, { step: 'go' as const, file: go }, over] };
  const { w, folder, chatId, goal, prove, land, worktree } = await ready(t, script);
  const goalId = await goal();
  await prove(goalId);
  const other = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: other });
  await w.act({ type: 'name', chatId: other, title: 'Beside it' });
  await w.send(other, 'talk');
  await until('it talks', () => w.chat(other).turnId);
  const { question } = await land(goalId);
  assert.match(question!.text, /“Beside it”/);
  await answer(w, goalId, 'Later');
  fs.writeFileSync(go, '');
  await w.turns(other, 2);
  const below = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: below });
  fs.mkdirSync(path.join(worktree, 'sub'));
  w.store.chats.change(below, { folder: path.join(worktree, 'sub') });
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual([read(folder, 'a.txt'), fs.existsSync(worktree), w.line(other).folder], ['goal\n', false, folder]);
  assert.deepEqual([w.line(below).folder, w.line(below).leftFolder], [folder, true], 'one in a folder of it too');
});

test('a goal that was made in a folder of its worktree takes all with it that lay in the worktree', async (t) => {
  const { w, folder, chatId, goal, prove, land, worktree } = await ready(t, { work: works('echo goal > a.txt', 'a.txt') });
  const other = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: other });
  fs.mkdirSync(path.join(worktree, 'sub'));
  w.store.chats.change(chatId, { folder: path.join(worktree, 'sub') });
  const goalId = await goal();
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual([fs.existsSync(worktree), w.line(chatId).folder, w.line(other).folder], [false, folder, folder]);
});

/** A goal in a worktree of its own, and somebody at work in the main checkout, where it is to land, until `go` is there. */
async function besideMain(t: TestContext, landing: Partial<Landing> = {}, work = works('echo goal > a.txt', 'a.txt')) {
  const go = path.join(newFolder('go'), 'go');
  const all = await ready(t, { work, other: [began, person, { step: 'go', file: go }, over] }, landing);
  const begin = async () => {
    const other = await all.w.begin('other', { projectId: 'r' });
    await until('at work', () => all.w.line(other).state === 'working');
    return other;
  };
  return { ...all, begin, letGo: () => fs.writeFileSync(go, '') };
}

test('somebody at work where the goal lands: asked by name before anything is done, and nothing there changes until the answer', async (t) => {
  const { w, folder, server, goal, prove, land, state, begin, letGo } = await besideMain(t, { after: 'touch after' });
  const goalId = await goal();
  await prove(goalId);
  const other = await begin();
  const before = sh(server, 'rev-parse', 'main');
  const { state: now, question } = await land(goalId);
  assert.deepEqual([now, question!.options, read(folder, 'a.txt'), fs.existsSync(path.join(folder, 'after')), sh(server, 'rev-parse', 'main') === before], ['needs-you', ['Land anyway', 'Later'], 'one\n', false, true]);
  assert.match(question!.text, /“other” is at work in the same folder/);
  await answer(w, goalId, 'Land anyway');
  await until('it is landed', () => state(goalId).state === 'done');
  assert.deepEqual([read(folder, 'a.txt'), w.line(other).state], ['goal\n', 'working']);
  letGo();
});

test('one who begins there while the goal is being landed: what is pushed is pushed, and the files wait for a word', async (t) => {
  const { w, folder, server, goal, prove, press, settled, state, begin, letGo } = await besideMain(t);
  const goalId = await goal();
  await prove(goalId);
  const [reached, push] = [path.join(newFolder('hook'), 'reached'), path.join(newFolder('hook'), 'push')];
  hook(server, 'pre-receive', `: > '${reached}'\nwhile ! test -e '${push}'; do sleep 0.02; done`);
  await press(goalId);
  await until('the push', () => fs.existsSync(reached));
  const other = await begin();
  fs.writeFileSync(push, '');
  const { state: now, question } = await settled(goalId);
  assert.deepEqual([now, read(folder, 'a.txt')], ['needs-you', 'one\n']);
  assert.match(question!.text, /“other” is at work/);
  letGo();
  await w.turns(other, 1);
  await answer(w, goalId, 'Land anyway');
  await until('it is landed', () => state(goalId).state === 'done');
  assert.equal(read(folder, 'a.txt'), 'goal\n');
});
