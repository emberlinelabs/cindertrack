import { spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';

/** Which processes each one began, by their numbers. Empty on Windows. */
export function childrenOfAll(): Map<number, number[]> {
  const ps = spawnSync('ps', ['-Ao', 'pid=,ppid='], { encoding: 'utf8', timeout: 5_000 });
  const children = new Map<number, number[]>();
  for (const line of (ps.stdout ?? '').split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (!child || parent === undefined || child === ps.pid) continue;
    children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  return children;
}

/**
 * The numbers of all processes below `pid`, also of those that made a group of their own. A process whose parent is gone is not among them.
 * Always empty on Windows, where `taskkill /T` walks the tree itself.
 */
export function processesBelow(pid: number): number[] {
  const children = childrenOfAll();
  const found = [...(children.get(pid) ?? [])];
  for (const next of found) found.push(...(children.get(next) ?? []));
  return found;
}

/** Sends a signal to a process, or to a group by its negative number. False: there is none. */
export function signal(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

/** Ends a process of the agent with everything below it at once, and comes back when it is gone. */
export async function endWithAllBelow(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, 'exit');
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  else for (const pid of [...processesBelow(child.pid), child.pid]) signal(pid, 'SIGKILL');
  await gone;
}
