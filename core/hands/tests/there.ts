// A computer over there without ssh: each script gets a shell and a process group of its own, as sshd gives it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Running } from '../../machines/ssh.ts';

/** Words before the shell, for a run by hand in a container: `CINDERTRACK_TEST_THERE="docker exec -i <name>"`. */
const before = (process.env.CINDERTRACK_TEST_THERE ?? '').split(' ').filter(Boolean);
/** The shells of this computer that stand for those one may meet. */
export const shells = before.length > 0 ? ['sh'] : ['/bin/sh', '/bin/dash', '/bin/bash'].filter((one) => existsSync(one));

export function there(shell: string) {
  const [program, ...words] = [...before, shell];
  const sh = (script: string, input = ''): string => {
    const { stdout, stderr, status } = spawnSync(program!, [...words, '-c', script], { input, maxBuffer: 64 * 1024 * 1024 });
    if (status !== 0) throw new Error(`${script}: ${stderr}`);
    return String(stdout);
  };
  const root = sh('cd -P "$(mktemp -d)" && pwd -P').trim();
  const all: Running[] = [];
  const at = (name: string) => path.posix.join(root, name);
  const quoted = (name: string) => `'${at(name).replaceAll("'", `'\\''`)}'`;
  return {
    root,
    at,
    sh: (script: string) => sh(`cd '${root}' && ${script}`),
    put(name: string, text: string): void {
      sh(`mkdir -p "$(dirname ${quoted(name)})" && cat >${quoted(name)}`, text);
    },
    text: (name: string): string => sh(`cat ${quoted(name)}`),
    has: (name: string): boolean => sh(`[ -e ${quoted(name)} ] && echo yes || true`) !== '',
    names: (folder = '.'): string[] => sh(`cd ${quoted(folder)} && ls -A`).split('\n').filter(Boolean),
    master: {
      start(script: string): Running {
        const child = spawn(program!, [...words, '-c', script], { detached: true, stdio: 'pipe' });
        let isDropped = false;
        const over = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(isDropped ? null : code)));
        child.stdin.on('error', () => {});
        // sshd closes its end of everything.
        const running = { in: child.stdin, out: child.stdout, said: child.stderr, over, drop: () => { isDropped = true; child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy(); } };
        all.push(running);
        return running;
      },
    },
    /** As when the line breaks. */
    cut: () => { for (const one of all) one.drop(); },
    close: () => void spawnSync(program!, [...words, '-c', `rm -rf '${root}'`]),
  };
}
export type There = ReturnType<typeof there>;
