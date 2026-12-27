import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import { adapterSuite } from '../../testkit/suite.ts';
import { pi } from '../index.ts';
import { noPi, startOf, withoutKeys } from './help.ts';
import { standIn } from './stand-in.ts';

withoutKeys();
const says = 'Voilà 🌱, is the café path clear?\u2028Clear 👩‍🌾.';
const wait = 'cindertrack goal wait';
const world = await standIn({
  talk: [{ think: 'hm', say: says }],
  act: [{ calls: [{ name: 'read', input: { path: 'a.txt' } }] }, { say: 'read' }],
  hang: [{ calls: [{ name: 'bash', input: { command: wait } }] }, { say: 'never' }],
  ask: [{ calls: [{ name: 'bash', input: { command: 'echo asked' } }] }, { say: 'asked' }],
  unknown: [{ calls: [{ name: 'teleport', input: { to: 'café' } }] }, { say: 'no' }],
});
after(async () => {
  await world.close();
  assert.deepEqual(world.strange, [], 'nothing was asked but what the tests foresee');
});

// A command that goes unasked and never ends by itself: a goal command, played by a script.
const bin = path.join(world.home, 'bin');
mkdirSync(bin);
writeFileSync(path.join(bin, 'cindertrack'), '#!/bin/sh\nsleep 600 & wait\n');
chmodSync(path.join(bin, 'cindertrack'), 0o755);
writeFileSync(path.join(world.folder, 'a.txt'), 'a\n');
world.environment.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

if (noPi) test('pi', { skip: noPi });
else adapterSuite('pi', () => pi, {
  start: () => startOf(world, { tools: { address: 'http://127.0.0.1:9', token: 'none', names: [] } }),
  talk: { text: 'talk', says },
  act: 'act',
  hang: 'hang',
  ask: { text: 'ask', answer: { kind: 'choice', choiceId: 'yes' } },
  unknownTool: { text: 'unknown', name: 'teleport' },
  limitMs: 20_000,
});
