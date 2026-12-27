import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { trueGit } from '../true-git.ts';
import { newFolder } from './repositories.ts';

test('a Git that stands before the one of the Mac is kept, and that one is started without its detour', { skip: process.platform !== 'darwin' && 'only a Mac has it' }, () => {
  const mine = newFolder();
  symlinkSync('/usr/bin/true', path.join(mine, 'git'));
  assert.equal(trueGit(`${mine}:/usr/bin:/bin`), 'git');
  const its = trueGit('/nowhere:/usr/bin:/bin');
  assert.notEqual(path.dirname(its), '/usr/bin');
  const version = (program: string) => execFileSync(program, ['--version'], { encoding: 'utf8' });
  assert.equal(version(its), version('/usr/bin/git'));
});
