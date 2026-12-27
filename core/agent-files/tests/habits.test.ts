import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { test } from 'node:test';

import { openHome } from './home.ts';

test('what the page of an agent shows stands in its own file, and only what was chosen is changed there', async (t) => {
  const { write, read, get, post } = openHome(t, { environment: { PATH: '/nowhere' } });
  // Found before any real one, and it answers nothing: what is chosen is seen all the same.
  chmodSync(write('home/.local/bin/claude', '#!/bin/sh\nexit 1\n'), 0o755);
  assert.deepEqual((await get('habits?agent=pi')).habits, null);
  const first = `{
  // mine
  "outputStyle": "Explanatory",
  "fallbackModel": ["a", "b"],
  "sandbox": { "enabled": true, "network": {} }
}
`;
  write('home/.claude/settings.json', first);
  const { habits } = await get('habits?agent=claude');
  assert.deepEqual([habits.style, habits.sandbox, habits.foldAt, habits.reserve], [{ now: 'Explanatory', names: [] }, true, { now: null, least: 100_000 }, ['a', 'b']]);
  // A project may have a style of its own, and that beats the person's.
  assert.equal((await get('habits?agent=claude&project=shop&names=no')).habits.style.ofProject, undefined);
  write('shop/.claude/settings.json', '{ "outputStyle": "Learning" }');
  assert.deepEqual((await get('habits?agent=claude&project=shop&names=no')).habits.style, { now: 'Explanatory', names: [], ofProject: 'Learning' });
  await post('habits', { project: null, agent: 'claude', set: { foldAt: 200_000 } });
  assert.equal(read('home/.claude/settings.json'), first.replace('"network": {} }', '"network": {} },\n  "autoCompactWindow": 200000'));
  await post('habits', { project: null, agent: 'claude', set: { style: null, sandbox: false, foldAt: null, reserve: ['c'] } });
  assert.equal(read('home/.claude/settings.json'), `{\n  // mine\n  "fallbackModel": ["c"],\n  "sandbox": { "network": {} }\n}\n`);
  assert.equal((await post('habits', { project: null, agent: 'claude', set: { foldAt: 5 } })).refused, 'too-small');
  assert.equal((await post('habits', { project: null, agent: 'codex', set: { sandbox: true } })).refused, 'cannot');
  assert.equal((await post('habits', { project: null, agent: 'claude', set: { other: true } })).refused, 'not-understood');
});
