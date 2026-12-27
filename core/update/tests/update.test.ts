import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { Refusal } from '../../refusal.ts';
import { root } from '../../programs.ts';
import { readableFrom } from '../../store/steps.ts';
import { until } from '../../tests/house.ts';
import { isVersion } from '../bring.ts';
import { keepNote, keepState, noteIn, ourselves, stateIn } from '../notes.ts';
import { comeBack, tidy } from '../over.ts';
import { updatesOn, whyIn } from '../update.ts';

test('of what a crash prints the line with the error is told, of ours the sentence', () => {
  assert.equal(whyIn('node:internal/modules:1\n    throw it;\n    ^\n\nError [ERR_MODULE_NOT_FOUND]: Cannot find package\n    at resolve (node:internal:1:2)\n\nNode.js v26.12.1\n'), 'Error [ERR_MODULE_NOT_FOUND]: Cannot find package');
  assert.equal(whyIn('(node:1) Warning: x\nno such table: nowhere\n'), 'no such table: nowhere');
});

test('only what is a version becomes the name of a folder and a word for npm', () => {
  assert.deepEqual(['0.1.0', '1.2.3-beta.1', '../../x', '1.0.0/../..', 'latest', '--global', '1.0'].map(isVersion), [true, true, false, false, false, false, false]);
});

test('what cannot be brought is refused, a press while one is under way is the same update, and a failure can be tried again', async (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'cindertrack-update-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  let [newer, brought]: [{ version: string; page: string; command: null } | null, number] = [null, 0];
  let settle: (error?: Error) => void = () => {};
  const steps: (string | null)[] = [];
  const over: string[][] = [];
  const open = (environment: NodeJS.ProcessEnv) => {
    const updates = updatesOn({
      data, environment, newer: () => newer, restart: (next) => void over.push(next()), news: () => void steps.push(updates.now().under?.step ?? null),
      bring: (_, version) => (brought++, new Promise((resolve, reject) => (settle = (error) => (error ? reject(error) : resolve({ version, root: '/brought' }))))),
      tryIt: async () => ({ version: '9.0.0', program: '/brought/core-main.js', knows: 99, took: 2_000 }),
    });
    return { updates, press: (to: string) => (updates.routes[0]!.run as unknown as (call: object) => object)({ body: { to } }) };
  };
  assert.throws(() => open({}).press('newer'), (error) => error instanceof Refusal && error.code === 'cannot', 'a checkout');
  assert.throws(() => open({ CINDERTRACK_TEST_RELEASES: 'x', CINDERTRACK_IN_APP: '1' }).press('newer'), /where it came from/);
  const { updates, press } = open({ CINDERTRACK_TEST_RELEASES: 'x' });
  for (const to of ['newer', 'before']) assert.throws(() => press(to), /not there any more/);
  newer = { version: '9.0.0', page: '', command: null };
  press('newer');
  press('newer');
  assert.equal(brought, 1);
  settle(new Refusal(502, 'not-brought', 'npm did not bring the new version whole. Try again.'));
  await until(() => updates.now().failed !== null);
  assert.deepEqual([updates.now().failed!.why, updates.now().under], ['npm did not bring the new version whole. Try again.', null]);
  assert.equal(stateIn(data), null, 'nothing was changed');
  press('newer');
  settle();
  await until(() => over.length > 0);
  assert.deepEqual([steps, updates.now().failed, over[0]![0], stateIn(data)], [['fetching', null, 'fetching', 'trying', 'going'], null, '/bin/sh', 'trying']);
  // Offered as a way back is only what is older and can work with the data.
  const offers = (version: string, knows: number) => {
    keepNote(data, { now: ourselves(), before: { version, root, program: '/x', knows }, failed: null, at: 1 });
    return updates.now().before;
  };
  assert.deepEqual([offers('0.0.9', readableFrom), offers('0.0.9', readableFrom - 1), offers('99.0.0', 99)], ['0.0.9', null, null]);
});

test('old versions are cleared away, but not the one to go back to, one that runs, or one that is just being brought, also behind a link', { skip: process.platform === 'win32' }, async (t) => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-tidy-')));
  const data = path.join(folder, 'link');
  mkdirSync(path.join(folder, 'data/versions'), { recursive: true });
  symlinkSync(path.join(folder, 'data'), data);
  const at = (name: string) => path.join(folder, 'data/versions', name);
  for (const name of ['1.0.0', '1.1.0', '1.2.0', 'try-old', '1.3.0']) {
    mkdirSync(at(name));
    if (name !== '1.3.0') utimesSync(at(name), 1, 1);
  }
  const runs = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', `${at('1.1.0')}/core-main.js`]);
  t.after(() => (runs.kill('SIGKILL'), rmSync(folder, { recursive: true, force: true })));
  await once(runs, 'spawn');
  keepNote(data, { now: ourselves(), before: { ...ourselves(), root: path.join(at('1.2.0'), 'node_modules/cindertrack') }, failed: null, at: 1 });
  await tidy(data);
  assert.deepEqual(['1.0.0', '1.1.0', '1.2.0', 'try-old', '1.3.0'].map((name) => existsSync(at(name))), [false, true, true, false, true]);
});

test('only the version before says that the newer one did not hold, by the notes and whatever the watcher could still write', (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'cindertrack-back-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  const other = { version: '9.0.0', root: '/x', program: '/x/core-main.js', knows: 99 };
  const stands = (state: 'trying' | 'back' | 'stands', now: typeof other, before: typeof other | null) => {
    keepNote(data, { now, before, failed: null, at: 1 });
    keepState(data, state);
    comeBack(data);
    const note = noteIn(data)!;
    return [stateIn(data), note.now.version, note.before?.version ?? null, note.failed?.version ?? null];
  };
  const { version } = ourselves();
  for (const state of ['back', 'trying'] as const) assert.deepEqual(stands(state, other, ourselves()), ['stands', version, null, '9.0.0'], state);
  assert.deepEqual(stands('back', ourselves(), other), ['trying', version, '9.0.0', null], 'the newer one itself, started past the command');
  assert.deepEqual(stands('trying', ourselves(), other), ['trying', version, '9.0.0', null]);
  assert.deepEqual(stands('stands', other, ourselves()), ['stands', '9.0.0', version, null]);
  assert.deepEqual(stands('back', other, { ...other, program: '/y' }), ['back', '9.0.0', '9.0.0', null], 'neither of the two');
});
