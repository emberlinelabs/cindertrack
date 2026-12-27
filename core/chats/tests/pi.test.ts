// The real Pi, on a stand-in for its provider: an agent that has our tools as a command in its shell.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { noPi, withoutKeys } from '../../../adapters/pi/tests/help.ts';
import { standIn } from '../../../adapters/pi/tests/stand-in.ts';
import { openWorld, options } from './world.ts';

test('Pi opens a goal from its shell, through the door of its runner', { skip: noPi }, async (t) => {
  withoutKeys();
  // As its preface names it, with nothing installed.
  const command = 'cindertrack goal open --title Quick --wish Fast';
  const world = await standIn({ go: [{ calls: [{ name: 'bash', input: { command } }] }, { say: 'done' }] });
  t.after(() => world.close());
  const w = await openWorld(t, {}, { environment: () => ({ PATH: process.env.PATH, ...world.environment }) });
  const chatId = await w.begin('go', { adapter: 'pi', options: { ...options, model: 'house/small', permission: 'free' } });
  await w.turns(chatId, 1);
  assert.deepEqual(w.core.goals.lines().map(({ title }) => title), ['Quick'], JSON.stringify(w.of(chatId, 'act')));
});
