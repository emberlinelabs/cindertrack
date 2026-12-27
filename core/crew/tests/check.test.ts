// "Ask another agent": what a person's press begins, and what the maker hears of it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, type TestContext } from 'node:test';

import type { ProofKind } from '../../../protocol/goals.ts';
import { until } from '../../chats/tests/world.ts';
import { put } from '../../git/tests/repositories.ts';
import { crewWorld } from './world.ts';

/** A goal whose maker, with delegation off, has nothing more to show. */
async function withGoal(t: TestContext, more: Parameters<typeof crewWorld>[1] = {}) {
  const c = await crewWorld(t, { delegation: { how: 'off' }, ...more });
  const { w } = c;
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'Two', wish: 'Make it two' });
  put(w.work, 'a.txt', 'two\n');
  await c.call(chatId, 'goal_prove', { kind: 'missing', text: 'No tests' });
  const goalId = w.core.goals.lines()[0]!.id;
  const check = (kind: 'read' | 'tried') => w.act({ type: 'goal-check', goalId, round: 1, kind });
  const reader = () => until('the reader', () => c.helpers(chatId).find(({ role }) => role === 'reader'));
  /** What the reader shows, from its running turn as far as the core cares, and the end of its look. */
  const show = async (id: string, found: number, fixed: number) => {
    const { ok } = await c.call(id, 'goal_prove', { kind: 'read', text: `${found} faults`, found, fixed });
    return ok;
  };
  const proof = () => w.store.proofs.ofGoal(goalId).findLast(({ kind }) => kind === 'read' satisfies ProofKind)!;
  return { ...c, chatId, goalId, check, reader, show, proof };
}

test('with delegation off the person can still have it read: twice pressed it is one reader, and no word tells the maker of helpers', async (t) => {
  const { w, chatId, check, reader, ended, go, told, helpers } = await withGoal(t);
  await Promise.all([check('read'), check('read')]);
  const { id } = await reader();
  await ended(id);
  assert.equal(helpers(chatId).length, 1);
  go('lead');
  await w.turns(chatId, 2);
  assert.match(told(chatId)[0]!, /The person had another agent read your change for "Two"/);
  assert.doesNotMatch(told(chatId)[0]!, /helper/i);
  assert.equal(w.store.goalChats.ofGoal(w.core.goals.lines()[0]!.id).at(-1)!.role, 'reader');
});

test('its findings stand with the goal; one that is ready goes back to work only for faults that are not mended', async (t) => {
  const { w, chatId, goalId, check, reader, show, proof, call, ended, go, told, row } = await withGoal(t);
  assert.ok((await call(chatId, 'goal_ready')).ok);
  go('lead');
  await w.turns(chatId, 1);
  await check('read');
  const { id } = await reader();
  await until('it reads', () => row(id).beganAt);
  assert.equal(await show(id, 0, 0), true);
  await ended(id);
  await until('nothing is left to tell', () => w.store.helpers.owed().length === 0);
  assert.deepEqual([w.core.goals.get(goalId).state, told(chatId), proof().ok, proof().old], ['ready', [], true, false]);

  // Asked again, it is the same reader, which is told what changed since; its answer is one more proof.
  put(w.work, 'b.txt', 'late\n');
  await check('read');
  await until('it reads again', () => row(id).run === 2 && row(id).beganAt);
  assert.equal(await show(id, 2, 1), false);
  await w.turns(chatId, 2);
  assert.match(w.said(id).findLast((text) => text.startsWith('> '))!, /only at whether what you found is mended[^]*git diff \w{40}[^]*b\.txt/);
  assert.doesNotMatch(w.said(id).findLast((text) => text.startsWith('> '))!, /^a\.txt/m);
  assert.deepEqual([w.core.goals.get(goalId).state, told(chatId).length], ['working', 1]);
  assert.match(told(chatId)[0]!, /2 found, 1 mended/);
  assert.equal(w.store.goalChats.ofGoal(goalId).filter(({ role }) => role === 'reader').length, 1);
});

test('what was read while the maker wrote on counts for the files as they were', async (t) => {
  const { w, check, reader, show, proof, row } = await withGoal(t);
  await check('read');
  const { id } = await reader();
  await until('it reads', () => row(id).beganAt);
  put(w.work, 'a.txt', 'three\n');
  await show(id, 0, 0);
  assert.equal(proof().old, true);
});

test('the person can write to a reader that is through: its copy is there again for that, and goes once more', async (t) => {
  const { w, check, reader, ended, row, go } = await withGoal(t);
  await check('read');
  const { id } = await reader();
  await ended(id);
  await until('its copy is gone', () => !row(id).made!.folder);
  const { folder } = w.chat(id);
  await w.send(id, 'what did you see?');
  await w.turns(id, 2);
  assert.equal(w.said(id).at(-1), 'what did you see?');
  await until('its copy is gone again', () => !row(id).made!.folder);
  assert.equal(fs.existsSync(folder), false);
  go('lead');
});

test('without Git a reader gets a copy of the whole folder', async (t) => {
  const { w, check, reader, ended } = await withGoal(t, { git: false });
  await check('read');
  const { id } = await reader();
  await until('its folder', () => w.chat(id).folder !== w.work);
  const copy = w.chat(id).folder;
  assert.match(copy, /worktrees\/work-reader-\w{4}$/);
  assert.equal((await ended(id)).how, 'done');
  await until('it is gone', () => !fs.existsSync(copy));
  assert.ok(fs.existsSync(`${w.work}/a.txt`));
});

test('a check that still waits when its goal is dropped never begins', async (t) => {
  const { w, chatId, goalId, check, reader, start, ended, go } = await withGoal(t, { delegation: { how: 'same', atOnce: 1 } });
  const long = await start(chatId, { task: 'long' });
  await check('read');
  const { id } = await reader();
  assert.equal(w.line(id).helper!.state, 'waiting');
  await w.act({ type: 'goal-drop', goalId });
  assert.deepEqual([(await ended(id)).how, w.rows(id).length], ['stopped', 0]);
  go('long');
  go('lead');
  await ended(long);
});
