import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { accountEnv } from './account.ts';
import { guardOf, type How } from './programs.ts';
import { Refusal } from '../refusal.ts';
import { Stop } from './stuck.ts';
import { trueGit } from './true-git.ts';
import { whyOf } from '../../adapters/why.ts';
import { withoutTokens } from '../../protocol/identity.ts';

export const minute = 60_000;

export type RunOptions = {
  input?: string | Buffer;
  /** Exit codes that are an answer and not a failure. */
  ok?: number[];
  env?: Record<string, string>;
  /** Milliseconds until it is stopped, with all it started. */
  time?: number;
  /** Bytes of output until it is stopped. */
  size?: number;
  /** Throws the output away; only the exit code counts. */
  silent?: boolean;
  /** Gets the output piece by piece; then it is not kept and has no limit. Must not throw. */
  each?: (piece: Buffer) => void;
  /** Once this holds for all it has printed, that is its answer. It is killed there, not asked to end: it might call back what it has begun. */
  until?: (out: string) => boolean;
};
export type Answer = { code: number; out: Buffer; said: string };

export class RunError extends Error {
  readonly why: 'failed' | 'time' | 'size' | 'no-folder' | 'no-program';
  readonly code: number | null;
  /** The program's own words, the last 4 KB. */
  readonly said: string;
  constructor(what: string, why: RunError['why'], code: number | null, said: string) {
    const reason = { failed: code === null ? 'was killed' : `ended with ${code}`, time: 'did not end in time and was stopped', size: 'printed too much and was stopped', 'no-folder': 'has no folder to run in', 'no-program': 'is not installed' }[why];
    super(`${what} ${reason}${said ? `: ${said}` : ''}`);
    this.why = why;
    this.code = code;
    this.said = said;
  }
}

/** There is no Git. A Mac without its developer tools has one that only says so. */
export const isMissing = ({ why, said }: RunError): boolean => why === 'no-program' || /xcode-select|no developer tools/i.test(said);
/** Looked at without starting it: on such a Mac that would open a window that offers to install them. */
export const isGitHere = (): boolean => {
  const folder = (process.env.PATH ?? '').split(path.delimiter).find((one) => one && ['git', 'git.exe'].some((name) => existsSync(path.join(one, name))));
  if (process.platform !== 'darwin' || folder !== '/usr/bin') return folder !== undefined;
  return ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app'].some((one) => existsSync(one));
};

/** Runs a program with a list of arguments, never through a shell. */
export async function run(program: string, args: string[], folder: string, options: RunOptions = {}): Promise<Answer> {
  const { input, ok = [0], env = process.env, time = minute, size = 64 * 1024 * 1024, silent = false, each, until } = options;
  const what = [path.basename(program), args.find((arg) => /^[a-z]/.test(arg) && !arg.includes('='))].join(' ').trim();
  // A session of its own: no terminal to ask in, and one number to stop all it started.
  const child = spawn(program, args, { cwd: folder, env: env as NodeJS.ProcessEnv, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let length = 0;
  let stopped: 'time' | 'size' | 'enough' | null = null;
  const signal = (name: NodeJS.Signals) => {
    // There are no groups of processes there.
    if (process.platform === 'win32') return void spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    try {
      process.kill(-child.pid!, name);
    } catch {
      // It has ended.
    }
  };
  let killer: NodeJS.Timeout | undefined;
  const stop = (why: 'time' | 'size') => {
    if (stopped) return;
    stopped = why;
    // Asked first: Git takes its lock files away.
    signal('SIGTERM');
    killer = setTimeout(() => signal('SIGKILL'), 5000);
  };
  const limit = setTimeout(() => stop('time'), time);
  child.stdin.on('error', () => {});
  child.stdin.end(input);

  const code = await new Promise<number | null>((resolve, reject) => {
    let over: { code: number | null } | null = null;
    let quiet: NodeJS.Timeout | undefined;
    // What a hook leaves running keeps the pipes open: after the end, a second without a word is enough.
    const listen = () => {
      if (!over) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => resolve(over!.code), 1000);
    };
    const take = (into: Buffer[]) => (data: Buffer) => {
      if (silent && into === out) return;
      if (each && into === out) {
        each(data);
        return listen();
      }
      length += data.length;
      if (length > size) stop('size');
      else into.push(data);
      if (until && into === out && !stopped && until(String(Buffer.concat(out)))) {
        stopped = 'enough';
        signal('SIGKILL');
      }
      listen();
    };
    child.stdout.on('data', take(out));
    child.stderr.on('data', take(err));
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') reject(new RunError(what, 'failed', null, whyOf(error)));
      else reject(existsSync(folder) ? new RunError(what, 'no-program', null, '') : new RunError(what, 'no-folder', null, folder));
    });
    child.on('exit', (code) => {
      over = { code };
      listen();
    });
    child.on('close', (code) => {
      clearTimeout(quiet);
      resolve(code);
    });
  }).finally(() => {
    clearTimeout(limit);
    clearTimeout(killer);
    child.stdout.destroy();
    child.stderr.destroy();
  });

  // A hook may print all it was given.
  const said = withoutTokens(wordsOf(Buffer.concat(err)) || (stopped ? '' : wordsOf(Buffer.concat(out))), env);
  if (stopped === 'enough') return { code: 0, out: Buffer.concat(out), said };
  if (stopped) throw new RunError(what, stopped, code, said);
  if (code === null || !ok.includes(code)) throw new RunError(what, 'failed', code, said);
  return { code, out: Buffer.concat(out), said };
}

/** The last 4 KB, without passwords in addresses. */
export const wordsOf = (bytes: Buffer): string =>
  String(bytes.subarray(-4096))
    .replace(/:\/\/[^\s/@]+@/g, '://')
    .replace(/[ \t]+$/gm, '')
    .trim();

/** Set by a Git that started us, such as in a hook: they lead to its repository, or change what a path means. */
export const foreign = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX|SHALLOW_FILE|QUARANTINE_PATH|CONFIG_PARAMETERS|EXTERNAL_DIFF|DIFF_OPTS|(LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS)$/;

/** Starts Git to read, and nothing with it that the repository names (`programs.ts`). What writes goes through `inTurn`. */
export function git(folder: string, args: string[], options: RunOptions = {}): Promise<Answer> {
  // Who asks a server needs what the person agreed to for that.
  return start(folder, args, { ...options, env: { GIT_OPTIONAL_LOCKS: '0', ...options.env } }, args[0] === 'ls-remote' ? 'act' : 'look');
}

/** Every Git of ours starts with this, so one that outlived us can be told from the person's own. */
export const ours = ['--no-pager', '-c', 'core.quotepath=off'];

/** Where Git speaks with a server it may sign in through `gh`. */
const goOut = new Set(['push', 'fetch', 'pull', 'ls-remote']);

async function start(folder: string, args: string[], options: RunOptions, how: How): Promise<Answer> {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !foreign.test(name)));
  const env = { ...own, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: ':', GIT_SEQUENCE_EDITOR: ':', GIT_MERGE_AUTOEDIT: 'no', ...(goOut.has(args.find((word) => !word.startsWith('-') && !word.includes('=')) ?? '') && (await accountEnv(folder))), ...options.env, ...(await guardOf(folder, how, options.env)) } as Record<string, string>;
  return run(trueGit(env.PATH), [...ours, ...(args[0] === 'diff' ? ['diff', '--no-ext-diff', '--no-textconv', ...args.slice(1)] : args)], folder, { ...options, env }).catch((error) => {
    // All that lay changes over others need it, and an older Git only prints how it is used.
    if (args[0] === 'merge-tree' && error instanceof RunError && error.code === 129) throw new Refusal(409, 'old-git', 'This needs Git 2.40 or newer. The Git on this computer is older: update it, then try again.');
    throw error;
  });
}

export type Write = typeof git;

/** The person's hooks may take their time, and so may a server. */
const write: Write = async (folder, args, options = {}) => {
  for (let wait = 100; ; wait *= 2) {
    try {
      return await start(folder, args, { time: 30 * minute, ...options }, 'act');
    } catch (error) {
      // An editor that shows the status holds this lock for a moment. Nothing was done without it, so trying again is safe.
      if (wait > 1600 || !(error instanceof RunError) || !/index\.lock': File exists/.test(error.said)) throw error;
      await pause(wait);
    }
  }
};

const turns = new Map<string, Promise<unknown>>();

/** One writer at a time in a repository with all its worktrees. `work` must not call `inTurn` for the same repository. */
export async function inTurn<T>(folder: string, work: (write: Write) => Promise<T>): Promise<T> {
  const repository = await repositoryOf(folder);
  const mine = (turns.get(repository) ?? Promise.resolve()).then(() => work(write));
  const over = mine.catch(() => {});
  turns.set(repository, over);
  void over.then(() => turns.get(repository) === over && turns.delete(repository));
  return mine;
}

/** The folder that all worktrees of a repository share. */
export async function repositoryOf(folder: string): Promise<string> {
  try {
    return realpathSync(line(await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])));
  } catch (error) {
    if (error instanceof RunError && (error.why === 'no-folder' || /not a git repository|gitfile does not point to/.test(error.said))) throw new Stop({ kind: 'gone', what: 'folder', name: folder });
    throw error;
  }
}

/** One line of an answer; a folder's name may itself hold line ends. */
export const line = (answer: Answer): string => String(answer.out).replace(/\n$/, '');
/** What `-z` prints. */
export const list = (answer: Answer): string[] => String(answer.out).split('\0').slice(0, -1);
