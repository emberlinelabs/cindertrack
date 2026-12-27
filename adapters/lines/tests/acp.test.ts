import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { Chat, overIn, standIn, wordsIn } from '../../acp/tests/help.ts';
import { byCard } from '../../index.ts';
import { aboutOf } from '../about.ts';
import { profileOf } from '../acp.ts';
import { readCard } from '../card.ts';

const given = {
  name: 'house', label: 'House', speaks: 'acp', program: ['house'], begin: ['--acp'], permissions: { ask: [], free: [] },
  signIn: { command: 'house login', keys: ['HOUSE_API_KEY'] }, environment: { HOUSE_QUIET: '1' },
};

test('a card for an agent that speaks the protocol: a chat, its words behind the program, and no key of another', async () => {
  const card = readCard(given);
  const { home, start } = standIn(profileOf(card, aboutOf(card)), 'own');
  const program = path.join(home, 'house');
  writeFileSync(program, `#!/bin/sh\necho "$@" > ${home}/words\nenv > ${home}/environment\nshift\nexec ${home}/program "$@"\n`, { mode: 0o755 });
  const adapter = await byCard(readCard({ ...given, program: [program] }), 'own:house').load();
  assert.deepEqual([adapter.id, adapter.label, adapter.signIn], ['own:house', 'House', 'house login']);
  const chat = await Chat.open(adapter, start({ environment: { OPENAI_API_KEY: 'x', HOUSE_API_KEY: 'y' } }));
  const events = await chat.turn('talk');
  assert.deepEqual([overIn(events).how, wordsIn(events)], ['done', 'Crêpes, 🌧️ then crème']);
  assert.equal(readFileSync(path.join(home, 'words'), 'utf8'), '--acp\n');
  const names = readFileSync(path.join(home, 'environment'), 'utf8').split('\n').map((line) => line.split('=')[0]);
  assert.deepEqual(['OPENAI_API_KEY', 'HOUSE_API_KEY', 'HOUSE_QUIET'].map((name) => names.includes(name)), [false, true, true]);
  assert.deepEqual(await chat.end(), []);
});
