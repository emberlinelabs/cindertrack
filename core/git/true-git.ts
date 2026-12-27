import { existsSync } from 'node:fs';
import path from 'node:path';
import { truePrograms } from '../../adapters/fence.ts';

/**
 * The Git to start: the one `PATH` leads to. On a Mac `/usr/bin/git` only looks up the true one, at each call and for longer than most of our questions
 * take, so that one is started itself. By its path and not over `PATH`, where the compilers beside it would come before those of the person's hooks.
 */
export function trueGit(PATH = process.env.PATH ?? ''): string {
  if (process.platform !== 'darwin' || PATH.split(':').find((one) => one && existsSync(path.join(one, 'git'))) !== '/usr/bin') return 'git';
  const folder = truePrograms();
  return folder ? path.join(folder, 'git') : 'git';
}
