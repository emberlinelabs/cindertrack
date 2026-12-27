import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { Found } from '../contract.ts';
import { trouble } from './link.ts';
import { models } from './models.ts';

export const homeOf = (environment: NodeJS.ProcessEnv) => environment.HOME || os.homedir();
/** Pi's own folder: settings, sign-ins, sessions. */
export const agentFolderOf = (environment: NodeJS.ProcessEnv) => environment.PI_CODING_AGENT_DIR || path.join(homeOf(environment), '.pi', 'agent');

/** In the PATH, or where Pi's own installer puts it. shortcut: no `pi.cmd`, until CinderTrack runs on Windows. */
export function pathOfPi(environment: NodeJS.ProcessEnv): string | null {
  const folders = [...(environment.PATH ?? '').split(path.delimiter).filter(Boolean), path.join(homeOf(environment), '.pi', 'agent', 'bin')];
  for (const folder of folders) {
    const file = path.join(folder, 'pi');
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
  return null;
}

const oldest = [1, 8, 0];
const isTooOld = (version: string) => {
  const parts = version.split('.').map(Number);
  const at = oldest.findIndex((part, index) => part !== parts[index]);
  return at >= 0 && parts[at]! < oldest[at]!;
};

async function versionOf(file: string, environment: NodeJS.ProcessEnv): Promise<string | null> {
  const { stdout } = await promisify(execFile)(file, ['--version'], { env: environment, timeout: 10_000 }).catch(() => ({ stdout: '' }));
  return /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null;
}

/** The program, or the reason why no chat can begin. */
export async function usablePi(environment: NodeJS.ProcessEnv): Promise<string> {
  const file = pathOfPi(environment);
  if (!file) throw trouble('not-installed', 'Pi is not installed: https://pi.dev');
  const version = await versionOf(file, environment);
  if (!version) throw trouble('does-not-start', `Pi does not start: \`${file} --version\` gives no version. Try \`pi update\`.`);
  if (isTooOld(version)) throw trouble('too-old', `Pi ${version} is too old, ${oldest.join('.')} is needed: \`pi update\``);
  return file;
}

export async function find(environment: NodeJS.ProcessEnv): Promise<Found> {
  const file = pathOfPi(environment);
  if (!file) return { installed: false, version: null, path: null, signedIn: null, toDo: { command: 'curl -fsSL https://pi.dev/install.sh | sh', address: 'https://pi.dev' } };
  const version = await versionOf(file, environment);
  if (!version || isTooOld(version)) return { installed: true, version, path: file, signedIn: null, toDo: { command: 'pi update' } };
  const signedIn = await models(environment, file).then((all) => all.length > 0, () => null);
  return { installed: true, version, path: file, signedIn, toDo: signedIn === false ? { command: 'pi auth login <provider>' } : null };
}
