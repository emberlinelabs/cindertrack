import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify, stripVTControlCharacters } from 'node:util';

import { trustFor, wordsFor } from './account.ts';
import { endWithAllBelow, processesBelow, signal } from '../processes.ts';
import { openRpc, type Request, type Rpc } from './rpc.ts';
import { whyOf } from '../why.ts';

export const trouble = (code: string, text: string) => Object.assign(new Error(text), { code });
export const install = 'npm install -g @openai/codex';
/** By its maker's own program, for a computer without npm: it brings Codex as one file that needs no Node. */
export const installAlone = 'curl -fsSL https://chatgpt.com/codex/install.sh | sh';

/** The first `codex` in the PATH, as a shell takes it. Looked for anew each time: an update replaces it. */
export function codexIn(environment: NodeJS.ProcessEnv): string | null {
  for (const folder of (environment.PATH ?? '').split(path.delimiter)) {
    // `npm run` puts the packages of a project first, and one of them may bring an older Codex.
    if (!folder || /[\\/]node_modules[\\/]\.bin[\\/]?$/.test(folder)) continue;
    const file = path.join(folder, 'codex');
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* Not here. */ }
  }
  return null;
}

export interface Server {
  rpc: Rpc;
  pid: number | undefined;
  /** Ends the process with everything it started. */
  end(): Promise<void>;
}

/** Starts `codex app-server` and greets it. `ended` is called once if the process goes away by itself. */
export async function startServer(
  { environment, folder, args = [], socket }: { environment: NodeJS.ProcessEnv; folder: string; args?: string[]; /** It listens there, for others too. */ socket?: string },
  hear: { asked(request: Request): void; news(method: string, params: unknown): void; ended(why: Error): void },
): Promise<Server> {
  const file = codexIn(environment);
  if (!file) throw trouble('not-installed', `Codex is not installed. Install it with: ${install}`);
  // `codex` is a small program that starts the real one. In a group of their own both can be ended when the first is gone.
  // One that listens does not go with its input, so it stays in the group of its runner, with which it is ended also when that was killed.
  const child = spawn(file, [...args, ...wordsFor(environment), ...trustFor(environment), 'app-server', ...(socket ? ['--listen', `unix://${socket}`] : [])], { cwd: folder, env: environment, stdio: 'pipe', detached: !socket });
  let words = '';
  child.stderr.setEncoding('utf8').on('data', (more: string) => (words = (words + more).slice(-4_000)));
  const way = socket ? await import('./shared.ts').then(({ connectTo }) => connectTo(socket, () => child.pid === undefined || child.exitCode !== null || child.signalCode !== null)).catch(async (error) => {
    await endWithAllBelow(child);
    throw words ? trouble('agent-gone', stripVTControlCharacters(words).trim()) : error;
  }) : { input: child.stdin, output: child.stdout };
  const rpc = openRpc(way, hear);

  let ending: Promise<void> | null = null;
  const lost = (how: string | number | null) => {
    if (child.pid) signal(-child.pid, 'SIGKILL');
    const last = stripVTControlCharacters(words).trim().split('\n').slice(-3).join('\n');
    const more = last && `\n${last}`;
    const why = trouble('agent-gone', typeof how === 'number' ? `Codex ended unexpectedly (code ${how})${more}` : `Codex ended unexpectedly (${how})${more}`);
    rpc.end(why);
    if (!ending) hear.ended(why);
  };
  child.once('exit', (code, name) => lost(name ?? code));
  child.once('error', (error) => child.pid === undefined && lost(whyOf(error)));

  const end = async () => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const below = processesBelow(child.pid);
    const gone = once(child, 'exit');
    // Without input it goes away by itself and has everything written down.
    if (socket) signal(child.pid, 'SIGTERM');
    else child.stdin.end();
    await Promise.race([gone, pause(2_000, undefined, { ref: false })]);
    await endWithAllBelow(child);
    for (const pid of below) signal(pid, 'SIGKILL');
  };
  const server: Server = { rpc, pid: child.pid, end: () => (ending ??= end()) };
  try {
    await rpc.request('initialize', {
      clientInfo: { name: 'cindertrack', title: 'CinderTrack', version: '2' },
      // Without `requiredHumanApproval` a command that only a person may allow is refused unseen.
      capabilities: { experimentalApi: true, requestAttestation: false, requiredHumanApproval: true },
    });
    rpc.tell('initialized');
  } catch (error) {
    await server.end();
    throw error;
  }
  return server;
}

/** It may lie in the keychain, and OpenAI is told that it is over. Without a network Codex waits ten seconds for that and takes it away all the same. */
export async function signOut(environment: NodeJS.ProcessEnv): Promise<void> {
  const file = codexIn(environment);
  if (file) await promisify(execFile)(file, [...wordsFor(environment), 'logout'], { env: environment, timeout: 15_000 });
}

/** A server for a few questions, without a chat. */
export async function askServer<T>(environment: NodeJS.ProcessEnv, ask: (rpc: Rpc) => Promise<T>): Promise<T> {
  const server = await startServer({ environment, folder: environment.HOME || path.parse(process.cwd()).root }, {
    asked: ({ id }) => server.rpc.refuse(id, -32601, 'Not supported'), news() {}, ended() {},
  });
  try {
    return await ask(server.rpc);
  } finally {
    await server.end();
  }
}
