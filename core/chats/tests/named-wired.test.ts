import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openWorld, soon } from './world.ts';

test('a skill named in the first message of a chat goes with it to the agent', async (t) => {
  const world = await openWorld(t, {}, soon);
  const chatId = await world.begin('@lean hello');
  await world.turns(chatId, 1);
  assert.deepEqual(world.of(chatId, 'words')[0]!.body.files?.map(({ name }) => name), ['skill lean.md']);
});
