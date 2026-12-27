import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { openStore } from '../../../core/store/open.ts';
import { makeHome } from '../home.ts';

test('a small home has the chats, goals, helpers and pictures it says, and the same seed makes the same', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-measure-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const look = (name: string, seed: number) => {
    const made = makeHome(path.join(folder, name), 'small', seed);
    const store = openStore(path.join(folder, name, 'data/cindertrack.db'));
    try {
      const chats = store.chats.lines();
      const rows = chats.flatMap(({ id }) => store.olderRows(id, null, 100_000).items);
      return { made, chats, rows, goals: store.goals.list(), projects: store.projects.list(), found: store.findWords('harbour', 5) };
    } finally {
      store.close();
    }
  };
  const { made, chats, rows, goals, projects, found } = look('a', 7);
  assert.equal(made.chats, 12);
  assert.equal(chats.length, 12);
  assert.equal(rows.length, made.rows);
  assert.equal(projects.length, 3);
  assert.ok(goals.length >= 3 && goals.length <= 7, `${goals.length} goals`);
  assert.ok(chats.some(({ parentChatId, helper }) => parentChatId !== null && helper), 'a helper');
  assert.ok(rows.some((row) => row.kind === 'words' && row.body.files.length > 0), 'a picture');
  assert.ok(rows.some((row) => row.kind === 'turn' && row.body.used.output > 0), 'usage');
  assert.ok(found.length > 0, 'its words can be found');
  assert.equal(new Set(rows.map(({ kind }) => kind)).size >= 4, true);
  const longest = chats.find(({ id }) => id === made.longest)!;
  assert.ok(chats.every(({ cursor }) => cursor.seq <= longest.cursor.seq));

  const again = look('b', 7);
  assert.deepEqual(again.chats.map(({ id, title }) => [id, title]), chats.map(({ id, title }) => [id, title]));
  assert.equal(again.made.rows, made.rows);
  assert.notDeepEqual(look('c', 8).chats.map(({ title }) => title), chats.map(({ title }) => title));
});
