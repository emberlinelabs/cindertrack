import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

import { endOf, namedIn, printedOf, shellOf } from '../printed.ts';
import { endWithAllBelow } from '../processes.ts';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'printed-')));
const at = (name: string) => path.join(root, name);
const running: ChildProcess[] = [];
afterEach(() => Promise.all(running.splice(0).map(endWithAllBelow)));
after(() => rmSync(root, { recursive: true }));

/** A shell that prints into this file, as Claude begins one, or into a pipe. It is there once `sign` is. */
async function shell(line: string, sign: string, file?: string): Promise<number> {
  const out = file && openSync(file, 'w');
  const child = spawn('/bin/sh', ['-c', `${line}\ntrue`], { cwd: root, stdio: ['ignore', out || 'pipe', out || 'pipe'] });
  if (out) closeSync(out);
  running.push(child);
  const has = () => existsSync(at(sign)) && readFileSync(at(sign), 'utf8') !== '';
  for (const until = Date.now() + 10_000; !has(); await pause(20)) assert.ok(Date.now() < until, 'it began to print');
  return child.pid!;
}

test('what a command prints is read from the file its agent keeps', async () => {
  await shell('echo one; echo two; sleep 60', 'own', at('own'));
  assert.deepEqual(await printedOf({ file: at('own') }), { text: 'one\ntwo\n' });
});

test('a command that writes into another file is read there, and the file is named', async () => {
  await shell('(echo tests; sleep 60) > away.log 2>&1; echo over', 'away.log', at('empty'));
  assert.deepEqual(await printedOf({ file: at('empty') }), { text: 'tests\n', file: at('away.log') });
});

test('it is found below a script, and by the number of the shell alone', async () => {
  writeFileSync(at('script.sh'), 'NAME=deep\n(echo inside; sleep 60) > "$NAME.log"\ntrue\n');
  const pid = await shell('sh script.sh', 'deep.log');
  assert.deepEqual(await printedOf({ pid, text: '' }), { text: 'inside\n', file: at('deep.log') });
});

test('what a program below writes for itself is not what the command prints', async () => {
  await shell('echo begun; sh -c "(echo noise; sleep 60) > noise.log; true"', 'noise.log', at('said'));
  assert.deepEqual(await printedOf({ file: at('said') }), { text: 'begun\n' });
  const pid = await shell('sh -c "(echo hush; sleep 60) > hush.log; true" | cat', 'hush.log');
  assert.deepEqual(await printedOf({ pid, text: '' }), { text: '' }, 'its own words go through a pipe');
});

test('a shell is found by the line it was given', async () => {
  const line = 'echo found > found.log\n  sleep 60 # one of its own';
  const pid = await shell(line, 'found.log');
  assert.equal(shellOf(process.pid, line), pid);
  assert.equal(shellOf(process.pid, 'sleep 61'), undefined);
});

test('a command that only waits for a log of others shows that log, once somebody writes into it', () => {
  const began = Date.now();
  writeFileSync(at('release.log'), 'step 1\n');
  writeFileSync(at('source.ts'), 'code');
  writeFileSync(at('old.log'), 'long ago\n');
  utimesSync(at('old.log'), 1, 1);
  const line = `L=${at('release.log')}; until grep -q ^EXIT "$L"; do sleep 5; done; tail '${at('old.log')}' source.ts none.log`;
  assert.deepEqual(namedIn(line, root, began - 1_000), { text: 'step 1\n', file: at('release.log') });
  assert.deepEqual(namedIn('grep -c x <release.log', root, began - 1_000), { text: 'step 1\n', file: at('release.log') });
  assert.equal(namedIn(line, root, Date.now() + 60_000), null);
});

test('nothing is known: null; a file that is gone or is no text has no words', async () => {
  assert.equal(await printedOf({}), null);
  assert.equal(await printedOf({ file: at('never') }), null);
  writeFileSync(at('film'), Buffer.from([1, 0, 2]));
  assert.deepEqual(endOf(at('film')), { text: '' });
});

test('of a long one the end is given, from the beginning of a line', () => {
  writeFileSync(at('long'), 'ä line of words\n'.repeat(10_000));
  const { text, cut } = endOf(at('long'))!;
  assert.ok(text.startsWith('ä line') && text.endsWith('words\n') && text.length < 70_000);
  assert.equal(Buffer.byteLength(text) + cut!, 170_000);
});
