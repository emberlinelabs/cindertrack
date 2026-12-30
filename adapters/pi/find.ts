import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { Found } from '../contract.ts';
import { trouble } from './link.ts';
import { models } from './models.ts';

/** An extension for Pi and OMP that gives the model our tools, where it has no shell to call them in (`StartInput.handsOff`). */
export const handsFile = path.join(import.meta.dirname, 'hands.ts');

export const homeOf = (environment: NodeJS.ProcessEnv) => environment.HOME || os.homedir();
/** Pi's own folder: settings, sign-ins, sessions. */
export const agentFolderOf = (environment: NodeJS.ProcessEnv) => environment.PI_CODING_AGENT_DIR || path.join(homeOf(environment), '.pi', 'agent');

/** The program of an agent that speaks as Pi does. */
export interface Program {
  label: string;
  name: string;
  /** Where its own installer puts it, seen from the home of the person. */
  folder: string;
  oldest: readonly number[];
  install: { command: string; address: string };
  /** Its own commands. */
  update: string;
  signIn: string;
}
const itself: Program = {
  label: 'Pi', name: 'pi', folder: '.pi/agent/bin', oldest: [1, 8, 0],
  install: { command: 'curl -fsSL https://pi.dev/install.sh | sh', address: 'https://pi.dev' }, update: 'pi update', signIn: 'pi auth login <provider>',
};

/** In the PATH, or where its own installer puts it. shortcut: no `pi.cmd`, until CinderTrack runs on Windows. */
export function pathOf({ name, folder }: Program, environment: NodeJS.ProcessEnv): string | null {
  for (const place of [...(environment.PATH ?? '').split(path.delimiter).filter(Boolean), path.join(homeOf(environment), folder)]) {
    const file = path.join(place, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
  return null;
}
export const pathOfPi = (environment: NodeJS.ProcessEnv) => pathOf(itself, environment);

const isTooOld = (version: string, oldest: readonly number[]) => {
  const parts = version.split('.').map(Number);
  const at = oldest.findIndex((part, index) => part !== parts[index]);
  return at >= 0 && parts[at]! < oldest[at]!;
};

async function versionOf(file: string, environment: NodeJS.ProcessEnv): Promise<string | null> {
  const { stdout } = await promisify(execFile)(file, ['--version'], { env: environment, timeout: 10_000 }).catch(() => ({ stdout: '' }));
  return /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null;
}

/** The program, or the reason why no chat can begin. */
export async function usable(program: Program, environment: NodeJS.ProcessEnv): Promise<string> {
  const { label, oldest, install, update } = program;
  const file = pathOf(program, environment);
  if (!file) throw trouble('not-installed', `${label} is not installed: ${install.address}`);
  const version = await versionOf(file, environment);
  if (!version) throw trouble('does-not-start', `${label} does not start: \`${file} --version\` gives no version. Try \`${update}\`.`);
  if (isTooOld(version, oldest)) throw trouble('too-old', `${label} ${version} is too old, ${oldest.join('.')} is needed: \`${update}\``);
  return file;
}
export const usablePi = (environment: NodeJS.ProcessEnv) => usable(itself, environment);

/** `modelsOf`: what it offers; left out: that is not to be asked. None, or the trouble `signed-out`: it is signed in nowhere. */
export async function findProgram(program: Program, environment: NodeJS.ProcessEnv, modelsOf?: (file: string) => Promise<unknown[]>): Promise<Found> {
  const file = pathOf(program, environment);
  if (!file) return { installed: false, version: null, path: null, signedIn: null, toDo: program.install };
  const version = await versionOf(file, environment);
  if (!version || isTooOld(version, program.oldest)) return { installed: true, version, path: file, signedIn: null, toDo: { command: program.update } };
  const signedIn = modelsOf === undefined ? null : await modelsOf(file).then((all) => all.length > 0, (error) => (error.code === 'signed-out' ? false : null));
  return { installed: true, version, path: file, signedIn, toDo: signedIn === false ? { command: program.signIn } : null };
}
export const find = (environment: NodeJS.ProcessEnv) => findProgram(itself, environment, (file) => models(environment, file));
