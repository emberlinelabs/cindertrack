// Folders beside its own that a person gives a chat: from its beginning, and later.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { openWorld } from './world.ts';

test('a chat begins with further folders, and gets others from its next message on, also after a restart', async (t) => {
  const w = await openWorld(t, {});
  const root = fs.realpathSync(w.root);
  const [api, docs] = ['api', 'docs'].map((name) => path.join(root, name)) as [string, string];
  for (const folder of [api, docs]) fs.mkdirSync(folder);
  fs.symlinkSync(api, path.join(root, 'link'));
  const chatId = await w.begin('one', { folders: [path.join(root, 'link'), api] });
  await w.turns(chatId, 1);
  const own = path.join(w.home, 'files', chatId);
  assert.deepEqual([w.startOf(chatId).moreFolders, w.line(chatId).folders], [[own, api], [api]]);
  const { agentSession } = w.chat(chatId);

  await w.act({ type: 'folders', chatId, folders: [docs, w.work] });
  assert.deepEqual(w.line(chatId).folders, [docs], 'its own folder is no further one');
  await w.restart();
  await w.send(chatId, 'two');
  await w.turns(chatId, 2);
  const start = w.startOf(chatId);
  assert.deepEqual([start.moreFolders, start.resume?.agentSession], [[own, docs], agentSession], 'the same session goes on');

  await w.act({ type: 'folders', chatId, folders: [] });
  assert.equal(w.line(chatId).folders, undefined);
});

test('only folders that are there, and never what is ours', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const give = (...folders: string[]) => w.act({ type: 'folders', chatId, folders });
  for (const folder of [path.join(w.root, 'nowhere'), 'work', w.home, path.join(w.home, 'files'), w.root, path.join(w.root, 'script.json')]) await assert.rejects(give(w.root + '/work', folder), { code: 'cannot' }, folder);
  assert.equal(w.line(chatId).folders, undefined);
});
