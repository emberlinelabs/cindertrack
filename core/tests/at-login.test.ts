import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { AtLoginSchema, type AtLogin } from '../../protocol/more-settings.ts';
import { atLoginOn, lastingNode, type RunSystem } from '../at-login.ts';
import { openStore } from '../store/open.ts';

/** A made-up home and a made-up system: nothing here reaches the real `launchctl` or `systemctl`. */
function world(t: TestContext, system: NodeJS.Platform, answers: Record<string, { code?: number; said: string }> = {}) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-login-')));
  const [home, data] = [path.join(folder, 'home'), path.join(folder, 'da & ta')];
  for (const one of [home, data]) mkdirSync(one);
  const command = ['node', 'main.ts'].map((name) => path.join(folder, name));
  for (const file of command) writeFileSync(file, '');
  const store = openStore('');
  t.after(() => (store.close(), rmSync(folder, { recursive: true })));
  const ran: string[] = [];
  const run: RunSystem = async (program, args) => {
    ran.push([program, ...args].join(' '));
    return { code: 0, said: '', ...answers[args.find((word) => word in answers) ?? ''] };
  };
  let stopped = 0;
  const open = (more: { data?: string; environment?: NodeJS.ProcessEnv; command?: string[] } = {}) => {
    const { routes } = atLoginOn({
      system, uid: 501, home, data, command, store, run, stop: () => stopped++,
      environment: { PATH: '/a:/b', ANTHROPIC_API_KEY: 'very-secret', CINDERTRACK_PORT: '3055' }, ...more,
    });
    const ask = async (method: string, where: string, body?: unknown) => (await routes.find((route) => route.method === method && route.path === where)!.run({ body } as never, {} as never)).body;
    return {
      get: async (): Promise<AtLogin> => AtLoginSchema.parse(await ask('GET', '/api/at-login')),
      turn: async (on?: boolean): Promise<AtLogin> => AtLoginSchema.parse(await ask('POST', '/api/at-login', { on })),
      stop: () => ask('POST', '/api/stop'),
    };
  };
  return { folder, command, home, data, store, ran, answers, open, stopped: () => stopped, plist: path.join(home, 'Library/LaunchAgents/app.cindertrack.plist'), unit: path.join(home, '.config/systemd/user/cindertrack.service') };
}

test('on a Mac a launch agent is written that starts this core with these settings and nothing secret, and no second core begins now', async (t) => {
  const { open, plist, ran, data, command } = world(t, 'darwin');
  const { get, turn } = open();
  assert.deepEqual([(await get()).can, (await get()).state], [true, 'off']);
  assert.equal((await turn(true)).state, 'on');
  const text = readFileSync(plist, 'utf8');
  for (const part of [...command.map((word) => `<string>${word}</string>`), '<key>PATH</key><string>/a:/b</string>', '<key>CINDERTRACK_PORT</key><string>3055</string>', `<string>${data.replace('&', '&amp;')}</string>`, '<key>RunAtLoad</key><true/>', '<key>SuccessfulExit</key><false/>', '<key>ThrottleInterval</key><integer>60</integer>']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /very-secret/);
  if (process.platform === 'darwin') execFileSync('plutil', ['-lint', plist]);
  assert.ok(ran.every((command) => command.startsWith('launchctl print-disabled')), ran.join('\n'));
});

test('switched off, no trace is left; a core that was itself started so is not ended by it', async (t) => {
  for (const [pid, ends] of [[1, true], [process.pid, false]] as const) {
    const { open, home, ran } = world(t, 'darwin', { print: { said: `app.cindertrack = {\n\tpid = ${pid}\n}` } });
    const { turn } = open();
    await turn(true);
    assert.equal((await turn(false)).state, 'off');
    assert.deepEqual(readdirSync(path.join(home, 'Library/LaunchAgents')), []);
    assert.equal(ran.includes('launchctl bootout gui/501/app.cindertrack'), ends);
  }
});

test('it says when the system was told not to start it, or when it is on for other data', async (t) => {
  const { open, plist, answers, ran } = world(t, 'darwin');
  await open().turn(true);
  answers['print-disabled'] = { said: 'disabled services = {\n\t"app.cindertrack" => disabled\n}' };
  assert.equal((await open().get()).state, 'blocked');
  await open().turn(true);
  assert.ok(ran.includes('launchctl enable gui/501/app.cindertrack'));
  const other = open({ data: '/other' });
  assert.equal((await other.get()).state, 'other');
  for (const on of [true, false]) await assert.rejects(other.turn(on), { status: 409 });
  assert.ok(existsSync(plist));
});

test('on Linux it is a unit of the person, taken back when systemd does not take it', async (t) => {
  const { open, unit, ran, answers, command } = world(t, 'linux', { 'is-enabled': { said: 'enabled\n' } });
  const { turn } = open();
  assert.equal((await turn(true)).state, 'on');
  assert.ok(readFileSync(unit, 'utf8').includes(`ExecStart="${command.join('" "')}"\n`));
  assert.match(readFileSync(unit, 'utf8'), /StartLimitIntervalSec=0[^]*Environment="CINDERTRACK_HOME=.*da & ta"[^]*KillMode=process\nRestart=on-failure\nRestartSec=30/);
  assert.deepEqual(ran.filter((command) => !command.includes('is-enabled')), ['systemctl --user daemon-reload', 'systemctl --user enable cindertrack.service']);
  await turn(false);
  assert.equal(existsSync(unit), false);
  assert.ok(!ran.some((command) => / (start|stop) /.test(command)));
  answers.enable = { code: 1, said: 'Failed to connect to bus' };
  await assert.rejects(turn(true), /Failed to connect to bus/);
  assert.equal(existsSync(unit), false);
  assert.deepEqual([(await world(t, 'win32').open().get()).can], [false]);
});

test('it is offered once, after the first phone was joined; its log is shown, and the server can be stopped', async (t) => {
  const { open, store, data, stopped } = world(t, 'darwin');
  const { get, turn, stop } = open({ environment: { CINDERTRACK_AT_LOGIN: '1' } });
  store.devices.add({ id: 'a', name: 'Chrome on Mac', tokenHash: 'x', pageKey: null, createdAt: 0, seenAt: 0 });
  assert.deepEqual([(await get()).offer, (await get()).log, (await get()).isSo], [false, null, true]);
  store.devices.add({ id: 'b', name: 'Safari on iPhone', tokenHash: 'y', pageKey: null, createdAt: 0, seenAt: 0 });
  assert.equal((await get()).offer, true);
  assert.equal((await turn()).offer, false);
  assert.equal((await get()).state, 'off');
  writeFileSync(path.join(data, 'at-login.log'), `${'x'.repeat(5000)}\nPort 3055 is taken`);
  assert.equal((await get()).log, 'Port 3055 is taken', 'without the line that was cut');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await stop();
  assert.equal(stopped(), 0, 'the answer goes first');
  t.mock.timers.tick(1000);
  assert.equal(stopped(), 1);
});

test('what is started is the Node a package manager keeps under one name, not the one of this version', (t) => {
  const { folder, command: [node] } = world(t, 'darwin');
  const bin = (name: string) => (mkdirSync(path.join(folder, name)), path.join(folder, name));
  const [other, kept, whole] = [bin('other'), bin('kept'), path.join(folder, 'whole')];
  writeFileSync(path.join(other, 'node'), '');
  symlinkSync(node!, path.join(kept, 'node'));
  // Some tools make such a folder for one terminal only.
  symlinkSync(folder, whole);
  assert.equal(lastingNode({ PATH: ['', '.', other, whole, kept].join(path.delimiter) }, node!), path.join(kept, 'node'));
  assert.equal(lastingNode({ PATH: [other, whole].join(path.delimiter) }, node!), node);
});

test('each start writes it anew when it names another program; a program that is gone is said', async (t) => {
  for (const system of ['darwin', 'linux'] as const) {
    const { open, plist, unit, ran, command, folder } = world(t, system, { 'is-enabled': { said: 'enabled\n' } });
    const file = system === 'darwin' ? plist : unit;
    await open().turn(true);
    const before = readFileSync(file, 'utf8');
    const next = path.join(folder, 'next-node');
    writeFileSync(next, '');
    rmSync(command[0]!);
    assert.equal((await open().get()).state, 'blocked');
    assert.equal(readFileSync(file, 'utf8'), before);
    ran.length = 0;
    // Other data: not ours to change.
    open({ data: '/other', command: [next, command[1]!] });
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal((await open({ command: [next, command[1]!] }).get()).state, 'on');
    assert.equal(readFileSync(file, 'utf8'), before.replaceAll(command[0]!, next));
    assert.equal(ran.includes('systemctl --user daemon-reload'), system === 'linux');
    // As a version wrote it that did not have it begun again.
    const now = readFileSync(file, 'utf8');
    writeFileSync(file, now.replace(/.*(KeepAlive|Restart=|ThrottleInterval).*\n/g, ''));
    open({ command: [next, command[1]!] });
    assert.equal(readFileSync(file, 'utf8'), now);
    rmSync(file);
    open();
    assert.equal(existsSync(file), false, 'nobody has switched it on');
  }
});

test('out of an AppImage it is refused: its files lie elsewhere each time', async (t) => {
  const { open, folder, unit, store } = world(t, 'linux');
  store.devices.add({ id: 'b', name: 'Safari on iPhone', tokenHash: 'y', pageKey: null, createdAt: 0, seenAt: 0 });
  const { get, turn } = open({ environment: { APPDIR: folder } });
  assert.deepEqual([(await get()).can, (await get()).offer], [false, false]);
  await assert.rejects(turn(true), { status: 409 });
  assert.equal(existsSync(unit), false);
  assert.equal((await open({ environment: { APPDIR: '/tmp/.mount_other' } }).get()).can, true, 'a core of its own, started in a terminal of that app');
});
