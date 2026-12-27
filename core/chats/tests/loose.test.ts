// Chats that belong to no project: each lives in a private folder of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { looseProject } from '../../../protocol/ids.ts';
import { openWorld } from './world.ts';

async function begin(t: TestContext) {
  const w = await openWorld(t, {});
  const { id } = await w.core.services.projects.loose();
  const chatId = await w.begin('one', { projectId: id });
  await w.turns(chatId, 1);
  return { w, id, chatId, folder: w.chat(chatId).folder };
}

test('each has a private folder below the data, and none of them stands among the projects', async (t) => {
  const { w, id, chatId, folder } = await begin(t);
  assert.equal(id, looseProject);
  const room = path.join(fs.realpathSync(w.home), 'loose');
  assert.equal(folder, path.join(room, chatId));
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
  assert.equal(w.startOf(chatId).folder, folder);
  const other = await w.begin('two', { projectId: id, ownFolder: true });
  assert.equal(w.chat(other).folder, path.join(room, other), 'it is one of its own anyway');
  assert.equal((await w.core.services.projects.loose()).id, id, 'there is one, however often it is asked for');
  assert.deepEqual(w.core.services.projects.list().map((project) => project.id), ['p']);
  await assert.rejects(async () => w.core.services.projects.takeOff(id), { code: 'cannot' });
  await w.restart();
  await w.send(chatId, 'three');
  await w.turns(chatId, 2);
  assert.equal(w.chat(chatId).folder, folder);
});

test('its folder goes with it when it is deleted, but not from under a branch of it', async (t) => {
  const { w, chatId, folder } = await begin(t);
  fs.writeFileSync(path.join(folder, 'made.txt'), 'made\n');
  const branch = 'branchofone1';
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: branch });
  const gone = async (id: string) => {
    await w.act({ type: 'archive', chatId: id, archived: true });
    await w.act({ type: 'delete', chatId: id }, 'phone', `delete ${id}`);
  };
  await gone(chatId);
  assert.equal(fs.existsSync(path.join(folder, 'made.txt')), true);
  await gone(branch);
  assert.equal(fs.existsSync(folder), false);
});

test('a chat that was read in and works in the folder of all of them takes nothing of theirs with it', async (t) => {
  const { w, id, chatId, folder } = await begin(t);
  fs.writeFileSync(path.join(folder, 'made.txt'), 'made\n');
  const { adapter, options } = w.chat(chatId);
  const readIn = 'readinasone1';
  w.store.chats.add({ id: readIn, projectId: id, title: 'Read in', adapter, options, folder: path.dirname(folder), createdAt: 1 });
  await w.act({ type: 'archive', chatId: readIn, archived: true });
  await w.act({ type: 'delete', chatId: readIn }, 'phone', 'delete');
  assert.equal(w.store.chats.get(readIn), null);
  assert.equal(fs.existsSync(path.join(folder, 'made.txt')), true);
});
