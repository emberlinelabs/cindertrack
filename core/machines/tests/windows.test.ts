// A Linux behind a Windows, over a real ssh. The Windows is played (`windows.ts`), so this holds what its sources say and no more.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { Agent, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { after, before, test, type TestContext } from 'node:test';
import { terminal } from '../../hands/scripts.ts';
import { targetOf } from '../hosts.ts';
import { createSsh, NoShell, type Ssh } from '../ssh.ts';
import { askOver } from '../ask.ts';
import { setUp } from '../there.ts';
import { openOurs, type Ours } from './ours.ts';
import { openSshHouse, skip, until, type SshHouse } from './ssh-house.ts';
import type { Windows } from './windows.ts';

const windows: Windows = { distros: ['Ubuntu-24.04', 'docker-desktop', 'Debian'], idle: 1_500, interop: true };
let house: SshHouse;
let ssh: Ssh;
let ours: string;
const box = targetOf('box')!;
before(async () => {
  if (skip) return;
  house = await openSshHouse({}, windows);
  house.trust();
  ssh = createSsh({ config: house.config, folder: path.join(house.folder, 'm') });
  ours = path.join(house.folder, 'ours');
});
after(async () => house?.close());

test('it lets us in and has no shell of ours, but names its Linux systems', { skip }, async () => {
  await assert.rejects(ssh.open(box, ours), (error) => error instanceof NoShell && error.state === 'failed' && /not recognized/.test(error.message));
  assert.deepEqual(await ssh.distros(box, ours), { all: ['Ubuntu-24.04', 'Debian'], said: '' });
  house.has({ ...windows, says: 'Windows Subsystem for Linux has no installed distributions.\r\nYou can install one with wsl.exe --install' });
  assert.deepEqual(await ssh.distros(box, ours), { all: [], said: 'Windows Subsystem for Linux has no installed distributions.' });
  house.has(windows);
});

test('what is run goes into the Linux, with its input whole, its words and its code', { skip }, async () => {
  const master = await ssh.open(box, ours, 'Ubuntu-24.04');
  assert.equal(await master.run('printf "%s %s\\n" "$WSL_DISTRO_NAME" "$((40 + 2))"'), 'Ubuntu-24.04 42\n');
  // Nothing of it is lost to the shell, which may read ahead of the line it is at.
  const sent = randomBytes(3_000_000);
  const sum = createHash('sha256').update(sent).digest('hex');
  const got = await master.run('(sha256sum 2>/dev/null || shasum -a 256) | cut -c 1-64\necho over', { input: Readable.from([sent.subarray(0, 100), sent.subarray(100)]) });
  assert.equal(got, `${sum}\nover\n`);
  await assert.rejects(master.run('echo gone wrong >&2\nexit 3'), { state: 'failed', message: 'gone wrong' });
  assert.equal(await master.run('exit 0\necho never'), '');
  await assert.rejects(ssh.open(box, ours, 'Gone'), NoShell);
  master.end();
  await master.ended;
});

test('what is heard while it runs goes into the Linux too: its input stays open, and its code and other words come apart', { skip }, async () => {
  const master = await ssh.open(box, ours, 'Ubuntu-24.04');
  const running = master.start('read -r first; printf "%s in %s\\n" "$first" "$WSL_DISTRO_NAME"; while read -r more; do echo "$more"; done; echo ends >&2; exit 7');
  const pieces = { out: '', said: '' };
  running.out.on('data', (piece) => (pieces.out += piece));
  running.said.on('data', (piece) => (pieces.said += piece));
  running.in.write('one\n');
  await until('it answers while it runs', () => pieces.out === 'one in Ubuntu-24.04\n');
  running.in.end('two\n');
  assert.equal(await running.over, 7);
  assert.deepEqual(pieces, { out: 'one in Ubuntu-24.04\ntwo\n', said: 'ends\n' });
  const dropped = master.start('echo begun; sleep 600');
  await once(dropped.out, 'data');
  dropped.drop();
  assert.equal(await dropped.over, null);
  master.end();
  await master.ended;
});

test('a terminal of the person opens in a folder of that Linux, whatever it is called', { skip }, async () => {
  const folder = path.join(house.home, `it's 100% "$HOME" \\ é`);
  mkdirSync(folder);
  const { program, words } = await ssh.terminal(box, ours, terminal(folder, 'echo "$WSL_DISTRO_NAME"'), 'Ubuntu-24.04');
  const child = spawn(program, words, { stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdin.end('pwd; exit\n');
  assert.deepEqual((await text(child.stdout)).split('\n').slice(-3), ['Ubuntu-24.04', folder, '']);
});

test('a port is the one of that Windows, which hands it on into the Linux', { skip }, async (t) => {
  const there = createServer((_, response) => void response.end('hello')).listen(0, '127.0.0.1');
  await once(there, 'listening');
  t.after(() => there.close());
  const master = await ssh.open(box, ours, 'Debian');
  const agent = new Agent();
  const answer = await askOver({ socketPath: await master.forward((there.address() as AddressInfo).port), agent }, { method: 'GET', path: '/', headers: {} }, () => new Error('Nobody answers'));
  assert.equal(answer.statusCode, 200);
  answer.resume();
  agent.destroy();
  master.end();
  await master.ended;
});

test('programs of that Windows are not taken for some of the Linux', { skip }, async (t) => {
  t.after(() => house.findsIn(house.node));
  house.findsIn(house.node, '/mnt/c/Program Files/nodejs', '/mnt/c/Users/sam/AppData/Roaming/npm', '/mnt/tools/bin');
  const master = await ssh.open(box, ours, 'Debian');
  assert.equal(await master.run(`${setUp}\nprintf "%s\\n" "$PATH"`), `${house.node}:/mnt/tools/bin:/usr/bin:/bin:/usr/sbin:/sbin\n`);
  master.end();
  await master.ended;
});

const lives = () => fetch(`${house.door()!.address}/health`).then((answer) => answer.ok, () => false);
/** The connection goes and none comes in, for longer than a Linux stays awake by itself. What became of it. */
async function leftAlone(core: Ours, id: string): Promise<string> {
  const before = house.idled().length;
  await house.down();
  await core.comesTo(id, 'away');
  // What had ended before the connection did is looked at too, while that still keeps the Linux awake: only the last word counts.
  return until('that Windows has looked at it for the last time', () => (house.looks() ? undefined : house.idled().slice(before).at(-1)));
}
async function added(t: TestContext, distro: string) {
  const core = await openOurs({ CINDERTRACK_SSH_CONFIG: house.config, CINDERTRACK_PACK: house.pack() });
  t.after(() => core.close());
  const { id } = (await core.ask('/api/machines', 'POST', { host: 'box' })).body.machine;
  const asks = await core.comesTo(id, 'pick-distro');
  assert.deepEqual(asks.distro, { all: ['Ubuntu-24.04', 'Debian'], its: null });
  assert.equal((await core.wish(id, { do: 'distro', distro: 'docker-desktop' })).status, 409);
  assert.equal((await core.wish(id, { do: 'distro', distro })).status, 200);
  return { core, id };
}

test('agents in that Linux go on when the connection breaks, and nothing keeps it awake once CinderTrack has ended there', { skip }, async (t) => {
  const { core, id } = await added(t, 'Debian');
  await core.comesTo(id, 'no-app');
  await core.wish(id, { do: 'put' });
  assert.equal((await core.comesTo(id, 'on')).words, '');
  assert.equal(await leftAlone(core, id), 'Debian stays');
  assert.ok(await lives(), 'its CinderTrack went on');

  await house.up();
  await core.comesTo(id, 'on');
  const waits = Number(readFileSync(path.join(house.home, '.cindertrack/keep-linux.sh.pid'), 'utf8'));
  await house.end();
  await until('what kept it awake has ended', () => { try { process.kill(waits, 0); return false; } catch { return true; } });
  assert.equal(await leftAlone(core, id).catch(() => 'Debian is ended'), 'Debian is ended');
  await house.up();
});

test('where nothing of Windows can be started from inside, it is said that the agents end with the connection, and so they do', { skip }, async (t) => {
  house.has({ ...windows, interop: false });
  t.after(() => house.has(windows));
  const { core, id } = await added(t, 'Ubuntu-24.04');
  assert.match((await core.comesTo(id, 'on')).words, /^Nothing could be started there that keeps this Linux awake/);
  assert.equal(await leftAlone(core, id), 'Ubuntu-24.04 is ended');
  assert.ok(!(await lives()));
  await house.up();
});
