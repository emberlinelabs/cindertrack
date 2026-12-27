import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { addNewPlaces, shellEnvironment } from '../shell-environment.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-shell-'));
after(() => rmSync(folder, { recursive: true, force: true }));

test('begun by a click or by the system it gets the environment of a terminal, whatever the shell prints beside it', { skip: process.platform === 'win32' }, async () => {
  const shell = path.join(folder, 'my shell');
  const own = { HOME: '/home/x', PATH: '/usr/bin:/bin', ELECTRON_RUN_AS_NODE: '1' };
  const write = (text: string) => { writeFileSync(shell, `#!/bin/sh\n${text}`); chmodSync(shell, 0o755); };
  write(`echo 'Welcome {"PATH":"wrong"}'; PATH=/own/bin:$PATH FROM_FILE='café né' /bin/sh -c "$2"; echo bye`);
  const read = await shellEnvironment(own, process.execPath, shell);
  assert.deepEqual([read.PATH, read.FROM_FILE, read.HOME, read.ELECTRON_RUN_AS_NODE, read.SHLVL], ['/own/bin:/usr/bin:/bin', 'café né', '/home/x', undefined, undefined]);
  write('exec sleep 60');
  const late = await shellEnvironment(own, process.execPath, shell, 200);
  assert.match(late.PATH!, /^\/usr\/bin:\/bin:.*\/home\/x\/\.local\/bin$/, 'a shell that hangs is not waited for');
  assert.equal((await shellEnvironment({ TERM: 'xterm', PATH: 'here' }, process.execPath, shell)).PATH, 'here');
});

test('what an installer has told the shell since is found, behind what was there', { skip: process.platform === 'win32' }, async () => {
  const shell = path.join(folder, 'told');
  writeFileSync(shell, `#!/bin/sh\nPATH=/home/x/.opencode/bin:/usr/bin:/bin /bin/sh -c "$2"`);
  chmodSync(shell, 0o755);
  const own: NodeJS.ProcessEnv = { TERM: 'xterm', PATH: '/usr/bin:/own' };
  await addNewPlaces(own, process.execPath, shell);
  assert.equal(own.PATH, '/usr/bin:/own:/home/x/.opencode/bin:/bin');
});
