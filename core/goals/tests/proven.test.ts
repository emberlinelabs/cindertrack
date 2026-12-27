import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { newFolder, put, read, sh } from '../../git/tests/repositories.ts';
import { answer, began, over, person, ready, works } from './ready.ts';
import { agreeAll } from './agree.ts';

const good = (server: string) => sh(server, 'show', 'main:a.txt');
const moved = (error: Error & { code: string }) => error.code === 'goal-moved';

test('files changed after the proof bring a ready goal back to work by itself, and red code does not land', async (t) => {
  const { w, server, chatId, goal, press, said, state } = await ready(t, { work: works('echo good > a.txt'), more: works('echo BROKEN > a.txt'), mend: works('echo good again > a.txt') });
  w.core.settings.change('r', { tests: 'grep -q good a.txt' });
  const goalId = await goal();
  const prove = () => w.core.goals.prove(goalId, { kind: 'tests', command: 'x' }, chatId);
  assert.equal((await prove()).ok, true);
  assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  const { seen } = (await w.core.goal(goalId))!.lands!;

  await w.send(chatId, 'more');
  await until('it works again', () => state(goalId).state === 'working');
  assert.match(said().at(-1)!, /^Changed after the proof: a\.txt\. So the goal is not ready any more/);
  assert.deepEqual([state(goalId).known, (await w.core.goal(goalId))!.missing], [[], ['tests']]);
  await assert.rejects(w.act({ type: 'goal-land', goalId, seen }), { code: 'goal-state' });
  await w.send(chatId, 'mend');
  await w.turns(chatId, 3);
  await prove();
  assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  await assert.rejects(w.act({ type: 'goal-land', goalId, seen }), moved, 'a press for what stood there before');
  assert.equal(good(server), 'one');
  await press(goalId);
  await until('it is landed', () => state(goalId).state === 'done');
  assert.equal(good(server), 'good again');
});

test('changed by hand between the look and the press: nothing lands, and the goal works again', async (t) => {
  const { w, server, goal, prove, worktree, state } = await ready(t, { work: works('echo goal > a.txt') });
  const goalId = await goal();
  await prove(goalId);
  const { seen } = (await w.core.goal(goalId))!.lands!;
  put(worktree, 'new.txt', 'x\n');
  await assert.rejects(w.act({ type: 'goal-land', goalId, seen }), moved);
  assert.deepEqual([state(goalId).state, good(server)], ['working', 'one']);
});

test('a turn that still runs at the press changes files: the landing stops before the commit and asks', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const late = works(`while ! test -e '${go}'; do sleep 0.02; done; echo late > a.txt`);
  const { w, server, chatId, goal, prove, press, settled, worktree, state } = await ready(t, { work: works('echo goal > a.txt'), late });
  const goalId = await goal();
  for (const [turn, reply] of [[2, 'Later'], [3, 'Let the agent do it']] as const) {
    await prove(goalId);
    await w.send(chatId, 'late');
    await until('it runs', () => w.chat(chatId).turnId);
    await press(goalId);
    if (turn === 3) put(worktree, 'b.txt', 'late\n');
    fs.writeFileSync(go, '');
    const { state: now, question } = await settled(goalId);
    assert.deepEqual([now, question!.options], ['needs-you', ['Let the agent do it', 'Later']]);
    assert.match(question!.text, turn === 2 ? /^Changed after the proof: a\.txt\. So nothing was landed/ : /: b\.txt\./);
    assert.equal(sh(worktree, 'log', '--format=%s'), 'first', 'not even a commit');
    await answer(w, goalId, reply);
    assert.equal(state(goalId).state, 'working');
    fs.rmSync(go);
  }
  await until('the order', () => w.said(chatId).some((text) => /^> Files changed after you proved this goal: b\.txt/.test(text)));
  assert.equal(good(server), 'one');
});

test('a hook that rewrites what is committed: the tests run again on what will be pushed', async (t) => {
  const { w, folder, server, chatId, goal, land } = await ready(t, { work: works('echo good > a.txt') });
  w.core.settings.change('r', { tests: 'grep -q good a.txt' });
  fs.writeFileSync(path.join(folder, '.git/hooks/pre-commit'), '#!/bin/sh\necho formatted > a.txt; git add a.txt\n', { mode: 0o755 });
  await agreeAll(w.core);
  const goalId = await goal();
  await w.core.goals.prove(goalId, { kind: 'tests', command: 'x' }, chatId);
  assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  assert.match((await land(goalId)).question!.text, /the tests are red/);
  assert.equal(good(server), 'one');
});

test('in a shared checkout only the goal\'s own files take it back to work; what changed later cannot go along', async (t) => {
  const { w, folder, chatId, goal, prove, press, land, state } = await ready(t, { work: [began, person, over], more: works('echo goal > a.txt', 'a.txt'), beside: works('echo beside > c.txt', 'c.txt') }, { how: 'commit' }, false);
  const goalId = await goal();
  await w.send(chatId, 'more');
  await w.turns(chatId, 2);
  await prove(goalId);
  const other = await w.begin('beside', { projectId: 'r' });
  await w.turns(other, 1);
  put(folder, 'mine.txt', 'x\n');
  const { apart, state: now } = (await w.core.goal(goalId))!;
  assert.deepEqual([now, apart.map(({ path, late }) => [path, late])], ['ready', [['c.txt', true], ['mine.txt', true]]]);
  await assert.rejects(press(goalId, { also: ['mine.txt'] }), (error: Error & { code: string }) => moved(error) && /mine\.txt/.test(error.message));
  assert.equal(state(goalId).state, 'ready');
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual([sh(folder, 'show', '--name-only', '--format='), read(folder, 'mine.txt')], ['a.txt', 'x\n']);
});
