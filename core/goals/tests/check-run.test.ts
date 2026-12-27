import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mock, test, type TestContext } from 'node:test';

import { withoutSecrets } from '../../agent-files/secrets.ts';
import { until } from '../../tests/house.ts';
import { checkLimit, inTurn, measure, readTarget, runCheck } from '../check-run.ts';
import { Refused } from '../states.ts';

const environment = { PATH: process.env.PATH, SHELL: '/bin/sh' };

function folderFor(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'check-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** Turns of the event loop instead of time: the clock of these tests stands still. */
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** A command that starts one child in its group and one that leaves the group, tells their numbers and never ends. */
const endless = `node -e "
  const { spawn } = require('node:child_process');
  const nap = ['-e', 'setInterval(() => {}, 1e6)'];
  const near = spawn(process.execPath, nap, { stdio: 'inherit' });
  const far = spawn(process.execPath, nap, { stdio: 'inherit', detached: true });
  require('node:fs').writeFileSync('new', [process.pid, near.pid, far.pid].join(' '));
  require('node:fs').renameSync('new', 'pids');
  console.log('halfway');
  setInterval(() => {}, 1e6);
"`;

test('it runs in the folder, without standard input, and tells exit code and output', async (t) => {
  const folder = folderFor(t);
  const ran = await runCheck('cat; pwd -P; echo oops >&2; exit 3', { folder, environment });
  assert.equal(ran.exitCode, 3);
  assert.equal(ran.stopped, null);
  assert.ok(ran.tail.includes(path.basename(folder)) && ran.tail.includes('oops'));
});

test('of a long output the end is kept, 4 KB of it', async (t) => {
  const ran = await runCheck(`node -e "process.stdout.write('é'.repeat(3e6) + 'the end')"`, { folder: folderFor(t), environment });
  assert.ok(ran.tail.endsWith('éthe end'));
  assert.ok(Buffer.byteLength(ran.tail) <= 4096 && Buffer.byteLength(ran.tail) > 4000);
  assert.ok(!ran.tail.includes('\uFFFD'), 'no half letter at the cut');
});

test('a command is stopped after 10 minutes with all it started', async (t) => {
  assert.equal(checkLimit, 600_000);
  const folder = folderFor(t);
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const running = runCheck(endless, { folder, environment });
  await until(() => existsSync(path.join(folder, 'pids')));
  const pids = readFileSync(path.join(folder, 'pids'), 'utf8').split(' ').map(Number);
  assert.deepEqual(pids.map(isAlive), [true, true, true]);
  mock.timers.tick(checkLimit);
  const ran = await running;
  assert.equal(ran.stopped, 'limit');
  assert.equal(ran.exitCode, null);
  await until(() => !pids.some(isAlive));
});

test('a signal stops it too, and one given before keeps it from starting', async (t) => {
  const folder = folderFor(t);
  const stop = new AbortController();
  const running = runCheck(endless, { folder, environment, signal: stop.signal });
  await until(() => existsSync(path.join(folder, 'pids')));
  stop.abort();
  assert.equal((await running).stopped, 'dropped');
  const late = await runCheck('touch started', { folder, environment, signal: stop.signal });
  assert.equal(late.stopped, 'dropped');
  assert.ok(!existsSync(path.join(folder, 'started')));
});

test('a server left running in the background does not hold the check up', async (t) => {
  const ran = await runCheck('sleep 1000 & echo ok', { folder: folderFor(t), environment });
  assert.deepEqual([ran.exitCode, ran.tail.trim()], [0, 'ok']);
});

test('a folder that is gone is told, not thrown', async () => {
  const ran = await runCheck('true', { folder: '/nowhere/at/all', environment });
  assert.equal(ran.exitCode, null);
  assert.match(ran.tail, /ENOENT/);
});

test('measure "16.4" against "< 17" is ok, against "< 16" is not; no number at all is not ok', () => {
  const at = (output: string, target: string) => measure(output, readTarget(target));
  assert.deepEqual(at('p95 16.4', '< 17'), { value: '16.4', ok: true });
  assert.deepEqual(at('p95 16.4', '< 16'), { value: '16.4', ok: false });
  assert.deepEqual(at('no idea', '< 17'), { value: undefined, ok: false });
  assert.equal(at('run 1: 30 ms\nrun 2: 16,4 ms', '< 17 ms').ok, true);
  assert.equal(at('17', '<= 17').ok, true);
  assert.equal(at('60', '> 60').ok, false);
  assert.equal(at('60', '>= 60 fps').ok, true);
  assert.equal(at('found 0', '= 0').ok, true);
  assert.equal(at('drift -3', '< 0').ok, true);
  assert.equal(at('v2-16', '= 16').ok, true, 'a dash between words is no minus');
  assert.equal(at('\u001b[32m16.4\u001b[0m', '< 17').value, '16.4', 'colours are no numbers');
  assert.deepEqual(measure('16.4', null), { value: '16.4', ok: true });
});

test('a number that can be read in two ways is never proven', () => {
  assert.deepEqual(measure('median 12,000 ms', readTarget('< 17 ms')), { value: '12,000', ok: false });
  assert.deepEqual(measure('12,000', null), { value: '12,000', ok: true });
  assert.throws(() => readTarget('< 2,000 ms'), /more than one way/);
});

test('a target that cannot be read is refused', () => {
  for (const target of ['fast', '17', '< fast', '!= 3', '']) assert.throws(() => readTarget(target), Refused, target);
});

test('checks of one project run one after the other, those of two side by side', async () => {
  const queue = inTurn();
  const log: string[] = [];
  const slow = Promise.withResolvers<never>();
  const check = (project: string, name: string, until: Promise<void> = Promise.resolve()) =>
    queue(project, () => (log.push(`+${name}`), until.finally(() => log.push(`-${name}`))));

  const red = assert.rejects(check('shop', 'one', slow.promise), /red/);
  const next = check('shop', 'two');
  await check('blog', 'other');
  assert.equal(log.join(' '), '+one +other -other');
  slow.reject(new Error('red'));
  await Promise.all([red, next]);
  assert.equal(log.join(' '), '+one +other -other -one +two -two', 'a red one does not hold up the rest');
});

test('the folder a shell began in is no secret, though the name of its variable sounds like one; a password is', () => {
  const its = { PWD: '/work/shop', OLDPWD: '/work/other', XAUTHORITY: '/home/sam/.Xauthority', MYSQL_PWD: 'correct horse' };
  const before = { ...process.env };
  Object.assign(process.env, its);
  try {
    assert.equal(withoutSecrets('failed in /work/shop/a.ts, not /work/other: /home/sam/.Xauthority, correct horse', its), 'failed in /work/shop/a.ts, not /work/other: /home/sam/.Xauthority, ••••••');
  } finally {
    for (const name of Object.keys(its)) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
  }
});
