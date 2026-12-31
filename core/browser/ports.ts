import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { ofProject } from '../shells/stop.ts';

/** What `lsof` prints, also when it could not look at everything and says so with its exit code. */
const lsof = (words: string[]) => new Promise<string>((done) => execFile('lsof', words, { maxBuffer: 16 * 1024 * 1024 }, (_, output) => done(output ?? '')));

/**
 * The ports on which programs of a project listen: those that were started in one of its folders and are neither an agent nor ours. Without `lsof` there are none, and the person has to allow them.
 * `trees`: of `worktreesOf`, taken as they are, for a link that came there since would lead out of the project.
 */
export async function portsUnder(folders: string[], home: string, trees: string[] = []): Promise<number[]> {
  const roots = [...folders.flatMap((folder) => {
    try {
      return [realpathSync(folder)];
    } catch {
      return [];
    }
  }), ...trees];
  const portsOf = new Map<string, number[]>();
  let pid = '';
  for (const line of (await lsof(['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).split('\n')) {
    if (line.startsWith('p')) portsOf.set((pid = line.slice(1)), []);
    const port = line.match(/^n.*:(\d+)$/)?.[1];
    if (port) portsOf.get(pid)?.push(Number(port));
  }
  if (roots.length === 0 || portsOf.size === 0) return [];
  const listeners = new Map<number, string>();
  for (const line of (await lsof(['-a', '-d', 'cwd', '-p', [...portsOf.keys()].join(','), '-Fpn'])).split('\n')) {
    if (line.startsWith('p')) pid = line.slice(1);
    const place = line.startsWith('n') ? line.slice(1) : null;
    const root = place && roots.find((root) => place === root || place.startsWith(root + path.sep));
    if (root) listeners.set(Number(pid), root);
  }
  return [...new Set([...(await ofProject(home, listeners))].flatMap((id) => portsOf.get(String(id)) ?? []))];
}
