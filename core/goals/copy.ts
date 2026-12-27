import { execFile } from 'node:child_process';
import { mkdir, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { trueGit } from '../git/true-git.ts';

const run = promisify(execFile);
const most = { files: 200_000, bytes: 1024 ** 3 };

/**
 * A folder once more at `place`, with what Git ignores, for trying things out. It leads nowhere back: in place of the repository stands a new one with one
 * commit, so that a test that asks Git gets an answer. Null: too large, no room, or stopped; then nothing is left of it. The caller removes it.
 */
export async function copyOf(folder: string, place: string, stop: AbortSignal): Promise<string | null> {
  const words = { signal: stop, maxBuffer: 64 * 1024 * 1024 };
  const git = (...args: string[]) => run(trueGit(), ['-C', place, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'user.name=CinderTrack', '-c', 'user.email=copy@cindertrack.invalid', ...args], {
    ...words, env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  try {
    await rm(place, { recursive: true, force: true, maxRetries: 3 });
    await mkdir(path.dirname(place), { recursive: true, mode: 0o700 });
    const { stdout: inodes } = await run('sh', ['-c', 'find "$1" | head -n "$2" | wc -l', 'sh', folder, String(most.files + 1)], words);
    if (Number(inodes) > most.files) return null;
    // On one disk of a Mac a copy takes no room until it is written to.
    const isClone = process.platform === 'darwin' && (await stat(folder)).dev === (await stat(path.dirname(place))).dev;
    if (!isClone) {
      const bytes = Number((await run('du', ['-sk', folder], words)).stdout.split('\t')[0]) * 1024;
      const { bavail, bsize } = await statfs(path.dirname(place));
      if (bytes > most.bytes || bytes * 2 > bavail * bsize) return null;
    }
    await run('cp', [...(process.platform === 'darwin' ? ['-cR'] : ['-a', '--reflink=auto']), folder, place], words);
    // Also those of worktrees and submodules in it: such a file names the place of the real repository.
    await rm(path.join(place, '.git'), { recursive: true, force: true, maxRetries: 3 });
    await run('find', [place, '-name', '.git', '-type', 'f', '-delete'], words);
    await git('init', '-q', '--template=');
    await git('add', '-A');
    await git('commit', '-q', '--allow-empty', '-m', 'As it was when it was copied');
    return place;
  } catch {
    await rm(place, { recursive: true, force: true, maxRetries: 3 });
    return null;
  }
}
