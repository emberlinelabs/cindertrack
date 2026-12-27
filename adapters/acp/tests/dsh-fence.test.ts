import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { behind, fenceHere, fenceWith } from '../../fence.ts';
import { dsh } from '../profiles/dsh.ts';

test('behind a fence the plugin of OpenCode Console can lock its folder, and nothing changes what a later start believes', { skip: fenceHere() === null && 'no fence can be made here' }, (t) => {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'dsh-fence-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const desk = path.join(home, '.local/share/opencode-console');
  const at = (name: string) => path.join(desk, name);
  const folder = path.join(home, 'project');
  for (const one of [folder, path.join(home, '.dsh'), at('cli'), at('logs')]) mkdirSync(one, { recursive: true });
  const run = (line: string) => {
    const fence = fenceWith({ fence: { write: [folder], closed: [], hidden: [], shown: [], cache: folder } }, dsh.ownData!({ home, environment: {} }));
    const { program, words } = behind(fence, '/bin/sh', ['-c', line]);
    return spawnSync(program, words, { cwd: desk }).status === 0;
  };
  assert.equal(run('mkdir locks'), false, 'who has not set it up opens nothing');
  const closed = ['cli/dsh-plugin.js', 'credential.json', 'deepseek-harness.json', 'auto-update.json', 'logs/auto-update.log'];
  for (const name of closed) writeFileSync(at(name), 'mine');
  assert.equal(run('chmod 700 . && mkdir locks && mkdir locks/one && rmdir locks/one'), true);
  for (const name of closed) run(`echo x > ${name}; echo x > new; mv new ${name}; rm -f ${name}`);
  run('mv cli other; rm -rf logs; ln -s /tmp logs');
  assert.deepEqual(closed.filter((name) => !existsSync(at(name)) || readFileSync(at(name), 'utf8') !== 'mine'), []);
});
