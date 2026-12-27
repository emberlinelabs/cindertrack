import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { options } from '../../chats/tests/world.ts';
import { commit, read, sh } from '../../git/tests/repositories.ts';
import { answer, ready, works } from './ready.ts';

/** Proven by a command its agent named, and with something new to merge, so that it is tested again when it lands. */
async function proven(t: Parameters<typeof ready>[0]) {
  const r = await ready(t, { work: works('echo 1 > one.txt') }, { how: 'merge' });
  const command = 'echo ran >> ../ran; true';
  r.w.store.chats.change(r.chatId, { options: { ...options, permission: 'ask' } });
  r.w.store.settings.set('r', 'agreedCommands', [command]);
  const goalId = await r.goal();
  assert.equal((await r.w.core.goals.prove(goalId, { kind: 'tests', command }, r.chatId)).ok, true);
  assert.deepEqual(await r.w.core.goals.ready(goalId, r.chatId), { ok: true });
  commit(r.folder, 'mine', { 'mine.txt': 'mine\n' });
  const rule = (how: 'refuse' | 'ask') => r.w.store.rules.add({ id: how, projectId: null, of: 'command', text: 'echo ran', how, at: Date.now() + 1000 });
  return { ...r, goalId, rule, ran: () => read(path.dirname(r.worktree), 'ran'), files: () => sh(r.folder, 'ls-tree', '--name-only', 'main').split('\n') };
}

test('a rule written after the proof holds for the tests a landing runs again: refused, nothing runs and nothing lands', async (t) => {
  const { goalId, rule, land, settled, w, files, ran } = await proven(t);
  const before = ran();
  rule('refuse');
  const stuck = await land(goalId);
  assert.equal(stuck.state, 'needs-you');
  assert.match(stuck.question!.text, /^Nothing was landed, because your rule “echo ran” refuses[^]*echo ran >>/);
  assert.equal(ran(), before, 'it did not run');
  assert.ok(!files().includes('one.txt'));
  w.store.rules.remove('refuse');
  await answer(w, goalId, 'Try again');
  assert.equal((await settled(goalId)).state, 'done');
  assert.ok(files().includes('one.txt'));
});

test('one that wants to be asked is asked about, and a yes lands it', async (t) => {
  const { goalId, rule, land, settled, w, files } = await proven(t);
  rule('ask');
  const stuck = await land(goalId);
  assert.deepEqual([stuck.state, stuck.question!.options[0]], ['needs-you', 'Run it']);
  assert.ok(!files().includes('one.txt'));
  await answer(w, goalId, 'Run it');
  assert.equal((await settled(goalId)).state, 'done');
  assert.ok(files().includes('one.txt'));
});
