import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { targetOf } from '../hosts.ts';
import { createSsh, Trouble, type Ssh } from '../ssh.ts';
import { codeFrom, lookThere, putNode, putThere, startThere, stopThere } from '../there.ts';
import { openSshHouse, skip, until, type SshHouse } from './ssh-house.ts';

let house: SshHouse;
let ssh: Ssh;
let ours: string;
const box = targetOf('box')!;
before(async () => {
  if (skip) return;
  house = await openSshHouse();
  ssh = createSsh({ config: house.config, folder: path.join(house.folder, 'm') });
  ours = path.join(house.folder, 'ours');
});
after(async () => house?.close());

const troubleOf = async (work: Promise<unknown>): Promise<Trouble> => {
  const error = await work.then(() => null, (thrown) => thrown);
  assert.ok(error instanceof Trouble, `It was no trouble: ${error}`);
  return error;
};

test('an unknown key is shown, and only the one that was agreed to lets us go on', { skip }, async () => {
  assert.equal((await troubleOf(ssh.open(box, ours))).state, 'unknown-key');
  const { line, fingerprint } = await ssh.keyOf(box);
  assert.equal(line.split(' ')[2], readFileSync(path.join(house.folder, 'host-key.pub'), 'utf8').split(' ')[1]);
  assert.match(fingerprint, /^SHA256:[\w+/]{43}$/);
  assert.ok(!existsSync(house.known), 'nothing is written into the file of the person');
  writeFileSync(ours, `${line}\n`);
  const master = await ssh.open(box, ours);
  assert.equal((await master.run('echo $((40 + 2))')).trim(), '42');
  master.end();
  await master.ended;
  assert.deepEqual(readdirSync(path.join(house.folder, 'm')), []);
});

test('a connection ends with what is run through it, and nothing goes another way after', { skip }, async () => {
  const master = await ssh.open(box, ours);
  const running = troubleOf(master.run('sleep 300'));
  await house.cut();
  assert.equal((await running).state, 'away');
  await assert.rejects(master.run('true'));
  assert.equal((await troubleOf(ssh.open(targetOf('nowhere')!, ours))).state, 'away');
});

test('a tunnel for a while ends when it is told to, and the connection goes on', { skip }, async () => {
  const there = createServer((_, response) => void response.end('hello')).listen(0, '127.0.0.1');
  await once(there, 'listening');
  const master = await ssh.open(box, ours);
  const { socketPath, end } = await master.tunnel((there.address() as AddressInfo).port);
  const visit = () => new Promise<string>((resolve, reject) => {
    request({ socketPath, agent: false }, async (response) => resolve(Buffer.concat(await response.toArray()).toString())).on('error', reject).end();
  });
  assert.equal(await visit(), 'hello');
  await end();
  await assert.rejects(visit(), /ENOENT|ECONNREFUSED/);
  assert.equal((await master.run('echo $((40 + 2))')).trim(), '42');
  master.end();
  there.close();
});

test('a changed key stops with the reason, also when the person knew the old one', { skip }, async () => {
  house.trust();
  house.newKey();
  await house.down();
  await house.up();
  for (const known of [ours, path.join(house.folder, 'none')]) {
    const { state, message } = await troubleOf(ssh.open(box, known));
    assert.equal(state, 'changed-key');
    assert.match(message, /SHA256:[\s\S]+has changed/);
    assert.doesNotMatch(message, /@@|Add correct/);
  }
  house.trust();
  const master = await ssh.open(box, path.join(house.folder, 'none'));
  master.end();
  await master.ended;
});

test('without a key of the person there is no prompt, only the reason', { skip }, async () => {
  appendFileSync(house.config, `Host stranger\n  HostName 127.0.0.1\n  Port ${house.port}\n  IdentityFile ${house.folder}/none\n  IdentitiesOnly yes\n  IdentityAgent none\n  UserKnownHostsFile ${house.known}\n`);
  const { state, message } = await troubleOf(ssh.open(targetOf('stranger')!, ours));
  assert.equal(state, 'not-let-in');
  assert.match(message, /Permission denied/);
});

test('the app is found or put there, starts, gives a code and ends', { skip }, async () => {
  const master = await ssh.open(box, ours);
  const first = await lookThere(master);
  assert.deepEqual(first, { ...first, node: process.versions.node, ownNode: null, program: null, version: null, port: null });
  assert.equal(first.system.os, { darwin: 'Darwin', linux: 'Linux' }[process.platform as string]);
  assert.equal(first.system.bits, 64);
  assert.ok(first.free! > 0);
  const file = house.pack();
  const pack = { version: '2.0.0-test', file: async () => file };
  await putThere(master, pack);
  await putThere(master, pack);
  const apps = path.join(house.home, '.cindertrack/app');
  assert.deepEqual(readdirSync(apps).sort(), ['2.0.0-test', 'current']);
  assert.deepEqual({ ...(await lookThere(master)), free: first.free }, { ...first, program: 'own', version: '2.0.0-test' });
  await startThere(master, 'own');
  const { port } = await lookThere(master);
  assert.equal(port, Number(new URL(house.door()!.address).port));
  const code = await codeFrom(master, 'own');
  assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await stopThere(master, 'own');
  assert.equal((await lookThere(master)).port, null);
  assert.equal(house.door(), null);
  master.end();
});

test('a broken file is not put in place', { skip }, async () => {
  const file = path.join(house.folder, 'broken.tgz');
  writeFileSync(file, 'no archive');
  const master = await ssh.open(box, ours);
  await assert.rejects(putThere(master, { version: '9.0.0', file: async () => file }), /could not be unpacked/);
  assert.deepEqual(readdirSync(path.join(house.home, '.cindertrack/app')).sort(), ['2.0.0-test', 'current']);
  master.end();
});

test('where no Node fits one is put there, for our app alone; one of the person that fits is used before it', { skip }, async (t) => {
  const bare = await openSshHouse();
  t.after(() => bare.close());
  // An old one, which their projects need.
  const old = path.join(bare.home, 'old');
  mkdirSync(old);
  writeFileSync(path.join(old, 'node'), '#!/bin/sh\n[ "$1" = -p ] && echo 18.20.4\nexit 1\n', { mode: 0o755 });
  bare.findsIn(old);
  bare.trust();
  const master = await createSsh({ config: bare.config, folder: path.join(bare.folder, 'm') }).open(box, ours);
  const first = await lookThere(master);
  assert.deepEqual([first.node, first.ownNode, first.program], ['18.20.4', null, null]);

  const build = bare.nodeBuild();
  const told: number[] = [];
  await putNode(master, build, build.file, (done) => told.push(done));
  await putNode(master, build, build.file);
  assert.equal(told.at(-1), build.bytes);
  const place = path.join(bare.home, '.cindertrack/node');
  assert.deepEqual(readdirSync(place).sort(), ['current', 'v99.0.0']);
  assert.deepEqual(readdirSync(path.join(place, 'current')).sort(), ['LICENSE', 'bin', 'lib'], 'nothing is there that nobody needs');
  const file = bare.pack();
  await putThere(master, { version: '2.0.0-test', file: async () => file }, { byOwnNode: true });
  const { ownNode, program } = await lookThere(master);
  assert.deepEqual([ownNode, program], ['99.0.0', 'own-node']);

  await startThere(master, 'own-node');
  assert.ok((await lookThere(master)).port);
  assert.match(await codeFrom(master, 'own-node'), /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const finds = readFileSync(path.join(bare.home, 'path-at-start'), 'utf8');
  assert.ok(finds.startsWith(old) && !finds.includes('.cindertrack'), `agents there find the Node of the person as before: ${finds}`);
  await stopThere(master, 'own-node');
  assert.equal(bare.door(), null);

  bare.findsIn(bare.node);
  assert.equal((await lookThere(master)).program, 'own');
  master.end();
});

test('a Node that does not run there, one that was cut off and one without room leave nothing behind', { skip }, async (t) => {
  const bare = await openSshHouse();
  t.after(() => bare.close());
  bare.trust();
  const ssh = createSsh({ config: bare.config, folder: path.join(bare.folder, 'm') });
  const place = path.join(bare.home, '.cindertrack/node');
  let master = await ssh.open(box, ours);
  const lame = bare.nodeBuild('v98.0.0', 'echo "libatomic.so.1: cannot open shared object file" >&2; false');
  await assert.rejects(putNode(master, lame, lame.file), /Node does not run there.*libatomic/);
  assert.deepEqual(readdirSync(place), []);

  const good = bare.nodeBuild();
  await assert.rejects(putNode(master, { ...good, sum: 'a'.repeat(64) }, good.file), /not what was sent/);
  assert.deepEqual(readdirSync(place), []);

  // Something that never ends is on its way when the line goes.
  const pipe = path.join(bare.folder, 'endless');
  await once(spawn('mkfifo', [pipe]), 'close');
  const feeding = spawn('sh', ['-c', `yes >'${pipe}'`]);
  t.after(() => feeding.kill('SIGKILL'));
  const cut = troubleOf(putNode(master, good, pipe));
  await until('it is on its way', () => readdirSync(place).some((name) => name.startsWith('.new')));
  await bare.cut();
  assert.equal((await cut).state, 'away');
  await until('nothing of it is left', () => readdirSync(place).length === 0);

  master = await ssh.open(box, ours);
  const poor = path.join(bare.home, 'poor');
  mkdirSync(poor);
  writeFileSync(path.join(poor, 'df'), '#!/bin/sh\necho Filesystem 1024-blocks Used Available Capacity Mounted\necho /dev/disk1 100000 90000 10000 90% /\n');
  chmodSync(path.join(poor, 'df'), 0o755);
  bare.findsIn(poor);
  assert.equal((await lookThere(master)).free, 10_000 * 1024);
  master.end();
});

test('an older Node goes once nothing runs on it, and a broken one is replaced', { skip }, async (t) => {
  const bare = await openSshHouse();
  t.after(() => bare.close());
  bare.trust();
  const master = await createSsh({ config: bare.config, folder: path.join(bare.folder, 'm') }).open(box, ours);
  const place = path.join(bare.home, '.cindertrack/node');
  const [one, two, three] = ['v96.0.0', 'v97.0.0', 'v98.0.0'].map((version) => bare.nodeBuild(version));
  await putNode(master, one!, one!.file);
  // An agent at work, as a runner would be.
  const busy = spawn('sleep', ['300'], { argv0: path.join(place, 'v96.0.0/bin/node') });
  t.after(() => busy.kill());
  await putNode(master, two!, two!.file);
  assert.deepEqual(readdirSync(place).sort(), ['current', 'v96.0.0', 'v97.0.0']);
  busy.kill();
  await once(busy, 'exit');
  writeFileSync(path.join(place, 'v97.0.0/bin/node'), 'no program');
  assert.equal((await lookThere(master)).ownNode, null);
  await putNode(master, two!, two!.file);
  assert.equal((await lookThere(master)).ownNode, '97.0.0');
  assert.deepEqual(readdirSync(place).sort(), ['current', 'v97.0.0']);
  await putNode(master, three!, three!.file);
  assert.deepEqual(readdirSync(place).sort(), ['current', 'v98.0.0']);
  master.end();
});
