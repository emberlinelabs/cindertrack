import { spawn, type ChildProcess } from 'node:child_process';

/** Keeps the computer from falling asleep, through a program of the system that lives no longer than this process, however it ends. */

const minute = 60_000;

/**
 * What Windows is asked for holds for the thread that asked, so the same one also waits. If Windows says no (0), the program ends at once, and
 * `createHold` tells that it cannot be done. shortcut: nobody has tried it on a Windows, before the first release for it somebody has to.
 */
const windows = (pid: number) => `Add-Type -TypeDefinition 'using System; using System.Diagnostics; using System.Runtime.InteropServices;
public static class NoSleep {
  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint needs);
  public static void Until(int pid) {
    const uint fromNowOn = 0x80000000, theSystem = 1;
    if (SetThreadExecutionState(fromNowOn | theSystem) == 0) return;
    try { Process.GetProcessById(pid).WaitForExit(); } catch (ArgumentException) {}
  }
}'
[NoSleep]::Until(${pid})`;

/** Null: nothing here can. With the agents for tests no computer is kept awake: they name a stand-in, or have none. */
export function commandFor(system: NodeJS.Platform, pid: number, environment: NodeJS.ProcessEnv): [string, ...string[]] | null {
  if (environment.CINDERTRACK_TEST_ADAPTERS === '1') return environment.CINDERTRACK_AWAKE_STAND_IN ? [environment.CINDERTRACK_AWAKE_STAND_IN, String(pid)] : null;
  if (system === 'darwin') return ['/usr/bin/caffeinate', '-i', '-w', String(pid)];
  if (system === 'linux') return ['systemd-inhibit', '--what=idle:sleep', '--who=CinderTrack', '--why=Agents are at work', 'tail', `--pid=${pid}`, '-f', '/dev/null'];
  if (system === 'win32') return ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', windows(pid)];
  return null;
}

export interface Hold {
  /** Whether it is needed now. It is let go a few seconds after it was needed last, so that it does not flicker between two turns. */
  need(isNeeded: boolean): void;
  /** `cannot`: nothing here can, or what should have done it does not stay. */
  readonly state: 'held' | 'free' | 'cannot';
  end(): void;
}

export function createHold({ command, graceMs = 5_000, changed = () => {} }: { command: [string, ...string[]] | null; graceMs?: number; changed?(): void }): Hold {
  let child: ChildProcess | null = null;
  let release: NodeJS.Timeout | undefined;
  let again: NodeJS.Timeout | undefined;
  let isNeeded = false;
  let hasFailed = false;
  let isOver = false;

  function begin(): void {
    if (child || !command || isOver) return;
    const [program, ...args] = command;
    // A group of its own: what it starts itself goes with it.
    const mine = spawn(program, args, { stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true });
    child = mine;
    const gone = () => {
      if (child !== mine) return;
      child = null;
      hasFailed = true;
      changed();
      // Whatever kept it from staying may be over; not at once, or it would be started without end.
      clearTimeout(again);
      again = setTimeout(() => isNeeded && begin(), minute).unref();
    };
    mine.once('error', gone).once('exit', gone);
    mine.once('spawn', () => {
      hasFailed = false;
      changed();
    });
    mine.unref();
  }

  function letGo(): void {
    const mine = child;
    child = null;
    clearTimeout(release);
    release = undefined;
    if (!mine?.pid) return;
    try {
      process.kill(process.platform === 'win32' ? mine.pid : -mine.pid, 'SIGTERM');
    } catch {
      // It has gone by itself.
    }
    changed();
  }

  return {
    need(now) {
      isNeeded = now;
      if (now) {
        clearTimeout(release);
        release = undefined;
        if (!hasFailed) begin();
      } else if (child) release ??= setTimeout(letGo, graceMs).unref();
    },
    get state() {
      return !command || hasFailed ? 'cannot' : child ? 'held' : 'free';
    },
    end() {
      isOver = true;
      clearTimeout(again);
      letGo();
    },
  };
}
