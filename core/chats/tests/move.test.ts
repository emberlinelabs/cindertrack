// A chat goes to another project: the agent begins anew there with what was said, and nothing of the old folder is lost.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Script } from '../../../adapters/testkit/scripted.ts';
import { newProject } from '../../git/tests/repositories.ts';
import { openWorld, until } from './world.ts';

async function begin(t: TestContext, script: Script = {}) {
  const w = await openWorld(t, script);
  const other = path.join(fs.realpathSync(w.root), 'other');
  fs.mkdirSync(other);
  w.store.projects.add({ id: 'q', name: 'Annex', path: other, missing: false });
  return { w, other };
}

test('the agent begins anew in the other folder and is told what was said and where that was', async (t) => {
  const { w, other } = await begin(t);
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const { agentSession, folder } = w.chat(chatId);
  await w.act({ type: 'move', chatId, projectId: 'q' });
  assert.deepEqual([w.chat(chatId).projectId, w.chat(chatId).folder, w.chat(chatId).agentSession], ['q', other, null]);
  assert.match(w.of(chatId, 'said').at(-1)!.body.text, /Annex/);
  // The same press again changes nothing.
  await w.act({ type: 'move', chatId, projectId: 'q' }, 'phone', 'again');
  assert.equal(w.of(chatId, 'said').length, 1);
  await w.restart();
  await w.send(chatId, 'two');
  await until('it answers there', () => w.said(chatId).includes('> two') && w.chat(chatId).turnId === null);
  const start = w.startOf(chatId);
  assert.deepEqual([start.folder, start.resume], [other, null]);
  assert.match(start.told!, /The person:\none/);
  assert.ok(start.told!.includes(folder), 'paths in what was said may mean the old folder');
  assert.notEqual(w.chat(chatId).agentSession, agentSession);
});

test('a chat without a project comes into one, and can still read what it made in its private folder', async (t) => {
  const { w } = await begin(t);
  const { id } = await w.core.services.projects.loose();
  const chatId = await w.begin('one', { projectId: id });
  await w.turns(chatId, 1);
  const { folder } = w.chat(chatId);
  fs.writeFileSync(path.join(folder, 'made.txt'), 'made\n');
  await w.act({ type: 'move', chatId, projectId: 'p' });
  await w.send(chatId, 'two');
  await until('it answers there', () => w.said(chatId).includes('> two') && w.chat(chatId).turnId === null);
  assert.equal(w.startOf(chatId).folder, w.work);
  assert.ok(w.startOf(chatId).moreFolders.includes(folder));
  assert.equal(fs.readFileSync(path.join(folder, 'made.txt'), 'utf8'), 'made\n');
});

test('not while it works, with a goal that is open, out of a folder of its own, or to where there is no folder', async (t) => {
  const { w, other } = await begin(t, { hang: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { step: 'await', command: 'fold' }] });
  const chatId = await w.begin('hang');
  await until('it works', () => w.chat(chatId).turnId);
  await assert.rejects(w.act({ type: 'move', chatId, projectId: 'q' }), { code: 'busy' });
  const idle = await w.begin('one');
  await w.turns(idle, 1);
  await assert.rejects(w.act({ type: 'move', chatId: idle, projectId: 'nowhere' }), { code: 'no-project' });
  const goal = await w.core.goals.open({ chatId: idle, title: 'G', wish: 'G' });
  await assert.rejects(w.act({ type: 'move', chatId: idle, projectId: 'q' }), { code: 'busy' });
  w.core.goals.drop(goal.id);
  fs.rmSync(other, { recursive: true });
  await assert.rejects(w.act({ type: 'move', chatId: idle, projectId: 'q' }), { code: 'cannot' });

  const { folder } = newProject({ 'a.txt': 'one\n' });
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  const own = await w.begin('one', { projectId: 'r', ownFolder: true });
  await w.turns(own, 1);
  await assert.rejects(w.act({ type: 'move', chatId: own, projectId: 'p' }), { code: 'has-work' });
});
