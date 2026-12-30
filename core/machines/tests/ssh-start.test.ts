import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { targetOf } from '../hosts.ts';
import { createSsh, lineFor, Trouble, type Master } from '../ssh.ts';
import { openSshHouse, skip, type SshHouse } from './ssh-house.ts';

let house: SshHouse;
let master: Master;
const opened = async () => createSsh({ config: house.config, folder: path.join(house.folder, 'm') }).open(targetOf('box')!, path.join(house.folder, 'none'));
before(async () => {
  if (skip) return;
  house = await openSshHouse();
  house.trust();
  master = await opened();
});
after(async () => {
  master?.end();
  await house?.close();
});

test('a script is one word to every login shell', () => {
  assert.equal(lineFor('echo "a b"'), `sh -c 'echo "a b"'`);
  assert.throws(() => lineFor("echo 'a'"), /single quote/);
});

test('a command is heard while it runs, takes what is said to it, and tells its code', { skip }, async () => {
  const running = master.start('echo begun; echo aside >&2; read -r word; echo "$word"; exit 7');
  const [first] = await once(running.out, 'data');
  assert.equal(String(first), 'begun\n');
  const said = once(running.said, 'data');
  running.in.end('on\n');
  const [second] = await once(running.out, 'data');
  assert.equal(String(second), 'on\n');
  assert.equal(String((await said)[0]), 'aside\n');
  assert.equal(await running.over, 7);
});

test('one that is let go of hears that its input has ended', { skip }, async () => {
  const running = master.start('echo $$; cat >/dev/null; echo over >"$HOME/heard"');
  await once(running.out, 'data');
  running.drop();
  assert.equal(await running.over, null);
  for (let tries = 0; tries < 200 && (await master.run('cat "$HOME/heard" 2>/dev/null || true')).trim() !== 'over'; tries++);
  assert.equal((await master.run('cat "$HOME/heard"')).trim(), 'over');
});

test('nobody waits for what does not end over there: neither after its time is up nor once it is let go of', { skip }, async () => {
  // Each of them ends when somebody says so in a file, and only after this side has stopped to wait.
  const script = 'echo begun; while [ ! -e "$HOME/may-end" ]; do sleep 0.1; done; echo ended >>"$HOME/ended"';
  await assert.rejects(master.run(script, { within: 300 }), { state: 'failed', message: 'begun' });
  const running = master.start(script);
  const heard = once(running.out, 'close');
  await once(running.out, 'data');
  running.drop();
  assert.equal(await running.over, null);
  await heard;
  assert.equal(await master.run('cat "$HOME/ended" 2>/dev/null; : >"$HOME/may-end"'), '');
});

test('when the connection breaks it says so, and gives no code', { skip }, async () => {
  const running = master.start('echo begun; sleep 300');
  await once(running.out, 'data');
  await house.cut();
  await assert.rejects(running.over, (error: Trouble) => error instanceof Trouble && error.state === 'away');
});
