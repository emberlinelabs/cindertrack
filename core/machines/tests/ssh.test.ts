import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { targetOf } from '../hosts.ts';
import { createSsh, Trouble, type Ssh } from '../ssh.ts';
import { codeFrom, lookThere, putThere, startThere, stopThere } from '../there.ts';
import { openSshHouse, skip, type SshHouse } from './ssh-house.ts';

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
  assert.deepEqual({ ...first, node: Number(first.node?.split('.')[0]) >= 24 }, { node: true, program: null, version: null, port: null });
  const file = house.pack();
  const pack = { version: '2.0.0-test', file: async () => file };
  await putThere(master, pack);
  await putThere(master, pack);
  const apps = path.join(house.home, '.cindertrack/app');
  assert.deepEqual(readdirSync(apps).sort(), ['2.0.0-test', 'current']);
  assert.deepEqual(await lookThere(master), { node: first.node, program: 'own', version: '2.0.0-test', port: null });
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
