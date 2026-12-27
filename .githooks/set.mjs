// `npm ci` lets Git ask the hooks of this folder. A copy without Git has none.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
if (existsSync(path.join(root, '.git'))) {
  try {
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
  } catch (error) {
    // Nobody shall go without the packages because of it.
    console.error(`Git was not told of the hooks: ${error.message}`);
  }
}
