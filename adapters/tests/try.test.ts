import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { cardOf, newFolder, programFor, standIn } from '../lines/tests/help.ts';
import { tryAgent } from '../try.ts';

function tryCard(kind: string, change: object = {}) {
  const home = newFolder();
  const file = path.join(home, 'card.json');
  writeFileSync(file, JSON.stringify({ ...cardOf(kind), program: [programFor(kind, home)], ...change }));
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, '../try.ts'), file], { env: { PATH: process.env.PATH, HOME: home, STAND_IN_HOME: home }, encoding: 'utf8' });
  return { status, stdout, stderr };
}

test('on the command line: a right card, one whose rules miss the answer, one that cannot be read, a program that is not there', () => {
  const right = tryCard('amp');
  assert.deepEqual([right.status, right.stderr], [0, '']);
  assert.match(right.stdout, /Version 1\.2\.3\nIt answered: Crêpes,[^]*This card is right\./);
  const blind = tryCard('continue', { drop: ['Crêpes'] });
  assert.equal(blind.status, 1);
  assert.match(blind.stderr, /✖ The turn did not end well: Continue: it ended without a word/);
  const broken = tryCard('amp', { permissions: {} });
  assert.deepEqual([broken.status, /needs at least one/.test(broken.stderr)], [1, true]);
  assert.match(tryCard('amp', { program: ['no-such-program'] }).stderr, /✖ Its program is not there\. To get it: curl/);
});

test('one that never comes to an end is given up, and nothing of it is left', async () => {
  const { adapter, environment, home } = standIn('aider', { asks: [] });
  writeFileSync(path.join(home, 'program'), '#!/bin/sh\n[ "$1" = --version ] && echo 1.0 && exit\nexec sleep 1000\n', { mode: 0o755 });
  const { broken } = await tryAgent(adapter, environment, 300);
  assert.deepEqual(broken, ['The turn was not over after 0 seconds.']);
});

test('only the most careful way is tried, and what a person has to know is said', async () => {
  const { adapter, environment, noted } = standIn('gemini');
  const { broken, notes } = await tryAgent(adapter, environment);
  assert.deepEqual(broken, []);
  assert.deepEqual(noted()[0]!.words.slice(2), ['--approval-mode', 'plan']);
  assert.ok(notes.some((note) => note.includes('Nobody has tried it here')));
  const amp = standIn('amp');
  assert.ok((await tryAgent(amp.adapter, amp.environment)).notes.some((note) => note.includes('Amp cannot be held back')));
});
