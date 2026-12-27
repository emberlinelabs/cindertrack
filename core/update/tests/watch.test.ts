import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { until } from '../../tests/house.ts';
import { watcher } from '../watch.ts';

const isHere = { skip: process.platform === 'win32', timeout: 60_000 };

/** Two cores that are small scripts: `say(text)` writes into `heard`, `state(word)` says how it stands. */
function watch(t: TestContext, { start, back = `say('old'); process.exit(0)`, seconds = 30, state = 'trying', words = [] }: { start: string; back?: string; seconds?: number; state?: string; words?: string[] }) {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-watch-'));
  const at = (name: string) => path.join(folder, name);
  const tools = `const fs = require('node:fs'); const say = (text) => fs.appendFileSync(${JSON.stringify(at('heard'))}, text + '\\n'); const state = (word) => fs.writeFileSync(${JSON.stringify(at('state'))}, word + '\\n'); const watched = () => process.env.CINDERTRACK_WATCHED === String(process.ppid);`;
  const command = (name: string, text: string) => {
    writeFileSync(at(`${name}.cjs`), `${tools}\n${text}`);
    writeFileSync(at(name), `${process.execPath}\n${at(`${name}.cjs`)}\na word of two\n`);
  };
  command('start', start);
  command('back', back);
  writeFileSync(at('seconds'), `${seconds}\n`);
  writeFileSync(at('state'), `${state}\n`);
  writeFileSync(at('watch.sh'), watcher);
  const child = spawn('/bin/sh', [at('watch.sh'), folder, ...words], { stdio: ['pipe', 'pipe', 'inherit'] });
  const gone = once(child, 'exit') as Promise<[number | null, string | null]>;
  t.after(() => (child.kill('SIGKILL'), rmSync(folder, { recursive: true, force: true })));
  const heard = () => (existsSync(at('heard')) ? readFileSync(at('heard'), 'utf8').trim().split('\n') : []);
  return { child, gone, heard, command, state: () => readFileSync(at('state'), 'utf8').trim() };
}

test('a version that dies while it is tried gives way to the one before, however it dies', isHere, async (t) => {
  for (const end of ['process.exit(1)', `process.kill(process.pid, 'SIGKILL')`]) {
    const w = watch(t, { start: `say('new ' + process.argv[2] + ' ' + watched()); ${end}` });
    assert.deepEqual(await w.gone, [0, null]);
    assert.deepEqual([w.heard(), w.state()], [['new a word of two true', 'old'], 'back']);
  }
});

test('one that hangs is ended, also where it does not heed the word, and gives way', isHere, async (t) => {
  const w = watch(t, { seconds: 1, start: `process.on('SIGTERM', () => say('deaf')); say('new'); setInterval(() => {}, 1000)` });
  assert.deepEqual(await w.gone, [0, null]);
  assert.deepEqual(w.heard(), ['new', 'deaf', 'old']);
});

test('one that holds stays, and its end is the end of the watcher, with the same code', isHere, async (t) => {
  for (const code of [0, 1]) {
    const w = watch(t, { start: `say('new'); setTimeout(() => state('stands'), 100); process.on('SIGTERM', () => setTimeout(() => (say('ended'), process.exit(${code})), 300)); setInterval(() => {}, 1000)` });
    await until(() => w.state() === 'stands');
    // The second wakes it while it waits for the end.
    w.child.kill('SIGTERM');
    setTimeout(() => w.child.kill('SIGTERM'), 100);
    assert.deepEqual(await w.gone, [code, null]);
    assert.deepEqual(w.heard(), ['new', 'ended']);
  }
});

test('one that is told to end while it is tried ends well, and is tried again at the next start', isHere, async (t) => {
  const w = watch(t, { start: `process.on('SIGTERM', () => process.exit(0)); say('new'); setInterval(() => {}, 1000)` });
  await until(() => w.heard().length > 0);
  w.child.kill('SIGTERM');
  assert.deepEqual(await w.gone, [0, null]);
  assert.deepEqual([w.heard(), w.state()], [['new'], 'trying']);
});

test('the next update goes over within the same watcher', isHere, async (t) => {
  const w = watch(t, { state: 'stands', start: `say('one'); process.on('SIGTERM', () => process.exit(75)); setInterval(() => {}, 1000)` });
  await until(() => w.heard().length > 0);
  w.command('start', `say('two ' + watched()); process.exit(0)`);
  w.child.kill('SIGTERM');
  assert.deepEqual(await w.gone, [0, null]);
  assert.deepEqual(w.heard(), ['one', 'two true']);
});

test('another update or the way back within the trial is no fault of the version that is tried', isHere, async (t) => {
  const w = watch(t, { start: `say('one'); process.on('SIGTERM', () => process.exit(75)); setInterval(() => {}, 1000)` });
  await until(() => w.heard().length > 0);
  w.command('start', `say('two'); process.exit(1)`);
  w.command('back', `say('one again'); process.exit(0)`);
  w.child.kill('SIGTERM');
  assert.deepEqual(await w.gone, [0, null]);
  assert.deepEqual([w.heard(), w.state()], [['one', 'two', 'one again'], 'back'], 'and the next one is on trial itself');
});

test('an end from outside is no fault of it either: a closed terminal, a stop before the core can hear it, another program at its port', isHere, async (t) => {
  for (const signal of ['SIGHUP', 'SIGTERM'] as const) {
    const w = watch(t, { start: `say('new'); setInterval(() => {}, 1000)` });
    await until(() => w.heard().length > 0);
    w.child.kill(signal);
    const [code] = await w.gone;
    assert.ok(code! > 128, `${signal}: ${code}`);
    assert.deepEqual([w.heard(), w.state()], [['new'], 'trying'], signal);
  }
  const w = watch(t, { start: `say('new'); process.exit(69)` });
  assert.deepEqual([await w.gone, w.heard(), w.state()], [[69, null], ['new'], 'trying']);
});

test('the words it is given go to the first start alone, after those of the command', isHere, async (t) => {
  const w = watch(t, { words: ['--open', '--json'], start: `say(process.argv.slice(2).join('|')); process.exit(1)`, back: `say(process.argv.slice(2).join('|')); process.exit(0)` });
  assert.deepEqual(await w.gone, [0, null]);
  assert.deepEqual(w.heard(), ['a word of two|--open|--json', 'a word of two']);
});
