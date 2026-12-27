#!/usr/bin/env node
// The command `cindertrack`. An agent in a chat has one of its own under this name.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { programAt } from './built.mjs';
import { newestBeside, watcherOf } from './newest.mjs';

const words = process.argv.slice(2);
// The desktop app brings its own, an agent speaks with the one that gave it this command, and one that is tried out answers for itself.
if (process.platform !== 'win32' && !process.env.CINDERTRACK_TOOLS && !process.env.CINDERTRACK_IN_APP && words[0] !== 'try-out') {
  const home = path.resolve(process.env.CINDERTRACK_HOME || path.join(homedir(), '.cindertrack'));
  const newest = newestBeside(import.meta.dirname, home);
  if (newest) process.execve(process.execPath, [process.execPath, ...process.execArgv, path.join(newest, 'cindertrack.mjs'), ...words], process.env);
  const watcher = words[0] === 'start' && watcherOf(import.meta.dirname, home);
  if (watcher) process.execve(watcher[0], [...watcher, ...words.slice(1)], process.env);
}
const commands = ['start', 'stop', 'status', 'pair', 'goal', 'update', 'remove', '--open', '--json', '--wait', '--project', '--level', '--back'];
/** Without a command, or with words for an agent, it is the program for a terminal (`tui/`). One small word that is no command is a slip, and `core/command` says so. */
const isForTerminal = !process.env.CINDERTRACK_TOOLS && (words.length === 0 ? process.stdin.isTTY && process.stdout.isTTY : !commands.includes(words[0]) && !(words.length === 1 && /^[a-z-]+$|^-[hv]$/.test(words[0])));

/** npm brings the one for this system beside us; in the sources it is where `cargo build --release` leaves it. */
function terminalProgram() {
  const name = process.platform === 'win32' ? 'ct.exe' : 'ct';
  try {
    return path.join(path.dirname(createRequire(import.meta.url).resolve(`cindertrack-ct-${process.platform}-${process.arch}/package.json`)), name);
  } catch {
    const built = path.join(import.meta.dirname, 'tui/target/release', name);
    return existsSync(built) ? built : null;
  }
}

/** Lays `ct` beside `cindertrack`, where npm has made a link of ours and no other program has this name: npm itself would stop at the other one. */
function layBeside(program) {
  const own = process.argv[1];
  const isLinked = process.platform !== 'win32' && path.basename(own) === 'cindertrack' && lstatSync(own).isSymbolicLink();
  const folders = [path.dirname(own), ...(process.env.PATH ?? '').split(path.delimiter)];
  if (!isLinked || folders.some((folder) => lstatSync(path.join(folder, 'ct'), { throwIfNoEntry: false }))) return false;
  try {
    symlinkSync(program, path.join(path.dirname(own), 'ct'));
    return true;
  } catch {
    return false;
  }
}

const program = isForTerminal ? terminalProgram() : null;
if (program) {
  const env = { ...process.env, CINDERTRACK_PROGRAM: import.meta.filename, CINDERTRACK_NODE: process.execPath, ...(words.length === 0 && layBeside(program) && { CINDERTRACK_NEW_NAME: 'ct' }) };
  // In place of this process, where the system can.
  if (process.platform !== 'win32') process.execve(program, [program, ...words], env);
  process.exitCode = spawnSync(program, words, { env, stdio: 'inherit' }).status ?? 1;
} else {
  if (isForTerminal) {
    console.error(`ct, the program for a terminal, is not installed here (docs/terminal.md says how). The app runs all the same: cindertrack start --open\nAll commands: cindertrack --help`);
    process.exit(1);
  }
  await import(pathToFileURL(programAt(process.env.CINDERTRACK_TOOLS ? 'core/cli' : 'core/command')).href);
}
