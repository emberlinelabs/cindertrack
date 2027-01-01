import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';

import type { Found } from '../contract.ts';
import { isFields } from './acts.ts';
import { about } from './about.ts';
import { environmentFor, wordsFor } from './environment.ts';

const isWindows = process.platform === 'win32';
// A wrapper script (`claude.cmd`) cannot be started without a shell.
const file = isWindows ? 'claude.exe' : 'claude';

function isProgram(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** The `claude` this person has: the one their shell would take, else one in the usual places. */
export function programOf(environment: NodeJS.ProcessEnv): string | undefined {
  const home = environment.HOME ?? environment.USERPROFILE;
  const inPath = (environment.PATH ?? environment.Path ?? '').split(path.delimiter).filter(path.isAbsolute);
  const inHome = home ? ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin'].map((place) => path.join(home, place)) : [];
  const others = isWindows ? [] : ['/opt/homebrew/bin', '/usr/local/bin'];
  return [...inPath, ...inHome, ...others].map((place) => path.join(place, file)).find(isProgram);
}

/** The one that comes with the SDK, which the SDK takes by itself when it is given no other. */
export function programOfSdk(): string | undefined {
  for (const kind of ['', '-musl']) {
    try {
      const { resolve } = createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk'));
      return resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${kind}/${file}`);
    } catch {
      // Not for this machine, or not brought along: the packed app comes without it.
    }
  }
  return undefined;
}

/** What it prints, also when it ends with an error, as `auth status` does without a sign-in. Null: no answer in time. */
const ask = (program: string, args: string[], env: Record<string, string>) =>
  new Promise<string | null>((resolve) => execFile(program, args, { env, timeout: 5_000 }, (_error, printed) => resolve(printed || null)));

/** Null when the answer is not one: an old program must not send a person to sign in again. */
function signInOf(printed: string | null, now: number): Pick<Found, 'signedIn' | 'account'> {
  const unknown = { signedIn: null, account: null };
  try {
    const state: unknown = JSON.parse(printed ?? '');
    if (!isFields(state) || typeof state.loggedIn !== 'boolean') return unknown;
    const end = typeof state.loginExpiresAt === 'string' || typeof state.loginExpiresAt === 'number' ? new Date(state.loginExpiresAt).getTime() : NaN;
    const signedIn = state.loggedIn && !(end < now);
    return { signedIn, account: signedIn && typeof state.email === 'string' ? state.email : null };
  } catch {
    return unknown;
  }
}

export async function find(given: NodeJS.ProcessEnv): Promise<Found> {
  const environment = environmentFor(given);
  const own = programOf(environment);
  const program = own ?? programOfSdk();
  if (!program) {
    return { installed: false, version: null, path: null, signedIn: null, toDo: about.install! };
  }
  const [version, state] = await Promise.all([ask(program, ['--version'], environment), ask(program, [...wordsFor(given), 'auth', 'status', '--json'], environment)]);
  const { signedIn, account } = signInOf(state, Date.now());
  const toDo = signedIn === false ? { command: `${own ? 'claude' : JSON.stringify(program)} auth login` } : null;
  return { installed: true, version: /\d+\.\d+\.\d+\S*/.exec(version ?? '')?.[0] ?? null, path: program, signedIn, account, toDo };
}

/** Takes the sign-in of an account out of the keychain, where its entry would outlive the folder. */
export async function leaveAccount(given: NodeJS.ProcessEnv): Promise<void> {
  const environment = environmentFor(given);
  const program = programOf(environment) ?? programOfSdk();
  if (program) await promisify(execFile)(program, [...wordsFor(given), 'auth', 'logout'], { env: environment, timeout: 15_000 });
}
