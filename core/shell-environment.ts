import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { delimiter } from 'node:path';

/** Of the app itself and of the shell that was asked: nobody's agents need them. */
const ours = /^(ELECTRON_|CHROME_|_$|PWD$|OLDPWD$|SHLVL$)/;
const clean = (all: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(all).filter(([name]) => !ours.test(name)));

/**
 * The environment a terminal of this person has. What was opened by a click, or begun at login, gets next to nothing: agents, their keys, Git
 * and Node would not be found. It is for the memory of the process alone. `node` says it, because every shell can start a program, and few can print their environment safely.
 */
export async function shellEnvironment(own: NodeJS.ProcessEnv, node: string, shell = userInfo().shell, limit = 10_000): Promise<NodeJS.ProcessEnv> {
  // Opened from a terminal it is there already.
  if (process.platform === 'win32' || own.TERM || !shell) return clean(own);
  const mark = randomUUID();
  const script = `process.stdout.write('${mark}' + JSON.stringify(process.env) + '${mark}')`;
  const said = await new Promise<string>((resolve) => {
    // Interactive shells do not hear a plain stop.
    const child = execFile(shell, ['-ilc', `'${node}' -e "${script}"`], { env: own, timeout: limit, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }, (_, out) => resolve(out));
    child.stdin?.end();
  });
  try {
    return clean({ ...own, ...JSON.parse(said.split(mark)[1]!) });
  } catch {
    return clean({ ...own, PATH: [own.PATH, '/opt/homebrew/bin', '/usr/local/bin', `${own.HOME}/.local/bin`].filter(Boolean).join(':') });
  }
}

/** The shell is asked anew, and what it finds programs in that we did not know is added at the end: nothing that was found before is found elsewhere now. */
export async function addNewPlaces(own: NodeJS.ProcessEnv, node: string, shell?: string): Promise<void> {
  const { PATH = '' } = await shellEnvironment({ ...own, TERM: undefined }, node, shell, 5_000);
  own.PATH = [...new Set([...(own.PATH ?? '').split(delimiter), ...PATH.split(delimiter)])].filter(Boolean).join(delimiter);
}
