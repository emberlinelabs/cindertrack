import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { until } from '../../chats/tests/world.ts';
import { commit, newFolder, put } from '../../git/tests/repositories.ts';
import { answer, ready, works } from './ready.ts';
import { row } from './row.ts';

for (const [name, text, state] of [['told to mend it', 'Let the agent do it', 'working'], ['told something else', 'Leave a.txt as it is in main', 'working'], ['told to wait', 'Later', 'ready']] as const)
  test(`why a landing was stuck does not stand there any more once the agent is ${name}`, async (t) => {
    const { w, folder, goal, prove, land } = await ready(t, { work: works('echo goal > a.txt') }, { how: 'merge' });
    const goalId = await goal();
    await prove(goalId);
    commit(folder, 'mine', { 'a.txt': 'mine\n' });
    assert.equal((await land(goalId)).state, 'needs-you');
    assert.equal((await w.core.goal(goalId))!.stuck!.why.kind, 'conflict');
    await answer(w, goalId, text);
    assert.equal(w.core.goals.get(goalId).state, state);
    // Put off, the reason still holds.
    assert.equal((await w.core.goal(goalId))!.stuck === null, state === 'working');
  });

test('a core that ended right before the line was written: the next one lands it in the line of its branch', async (t) => {
  const gate = path.join(newFolder('gate'), 'go');
  const r = await row(t, { one: 'echo 1 > one.txt' });
  r.w.core.settings.change('r', { tests: `until [ -e '${gate}' ]; do sleep 0.05; done` });
  commit(r.folder, 'mine', { 'mine.txt': 'mine\n' });
  r.w.core.goals.landing(r.goals.one!);
  await r.w.restart();
  await until('its tests', () => r.line('one').step === 'test');
  const [entry] = r.w.store.settings.get('all', 'landing-line') as { goalId: string; branch: string }[];
  assert.match(entry!.branch, /\nmain$/);
  put(path.dirname(gate), 'go', '');
  assert.equal((await r.settled('one')).state, 'done');
});
