import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { openStore } from '../open.ts';
import { steps } from '../steps.ts';
import { freshFile, freshStore } from './help.ts';

test('a file from before knows the sessions of its chats after the step', (t) => {
  const file = freshFile(t);
  const old = new DatabaseSync(file);
  old.exec(`${steps[0]}; PRAGMA user_version = 1;
    INSERT INTO projects (id, name, path) VALUES ('p', 'P', '/w');
    INSERT INTO chats (id, project_id, title, adapter, options, folder, created_at, changed_at, agent_session)
      VALUES ('c', 'p', 'C', 'claude', '{}', '/w', 1, 1, 's'), ('d', 'p', 'D', 'claude', '{}', '/w', 1, 1, NULL)`);
  old.close();
  const store = openStore(file);
  t.after(() => store.close());
  assert.deepEqual([store.outside.ownerOf('claude', 's'), store.outside.ownerOf('codex', 's')], ['c', null]);
});

test('a found chat is new once, and a chat that was taken in is never removed', (t) => {
  const store = freshStore(t);
  const found = { adapter: 'claude', agentSession: 's', folder: '/w', title: 'S', named: true, file: '/f', size: 1, createdAt: 1, changedAt: 1 };
  assert.deepEqual([store.outside.put(found), store.outside.put(found), store.outside.put({ ...found, size: 2 })], [true, false, true]);
  const chat = { id: 'n', projectId: 'p', title: 'N', adapter: 'claude', options: { model: null, effort: null, permission: 'ask' as const, fast: false }, folder: '/w', createdAt: 1, agentSession: 's' };
  store.outside.takeIn(chat, { seq: 0, model: null, context: null, rows: [], readTo: 2 });
  store.outside.remove('claude', 's');
  assert.deepEqual([store.outside.get('claude', 's')!.readTo, store.outside.list(), store.outside.filesOf('claude')], [2, [], []]);
});
