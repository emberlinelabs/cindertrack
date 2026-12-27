import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { writePrivateText } from '../private-file.ts';

/** One key for each agent, in a file only the person can read, as the agent's own program reads it. Nothing else of ours holds one. */
export function keysOfCredits(home: string) {
  const folder = path.join(home, 'credits');
  const fileOf = (agent: string) => path.join(folder, `${encodeURIComponent(agent)}.key`);
  /** By their files; what an agent prints is looked through for each. */
  const known = new Map<string, string | null>();

  function get(agent: string): string | null {
    if (!known.has(agent)) known.set(agent, existsSync(fileOf(agent)) ? readFileSync(fileOf(agent), 'utf8') : null);
    return known.get(agent)!;
  }
  return {
    agents: (): string[] => (existsSync(folder) ? readdirSync(folder) : []).flatMap((name) => (name.endsWith('.key') ? [decodeURIComponent(name.slice(0, -4))] : [])),
    fileOf,
    get,
    /** Tells one from another and gives nothing of it away. */
    markOf: (key: string): string => createHash('sha256').update(key).digest('base64url').slice(0, 16),
    put(agent: string, key: string): void {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writePrivateText(fileOf(agent), key);
      known.set(agent, key);
    },
    remove(agent: string): void {
      rmSync(fileOf(agent), { force: true });
      known.set(agent, null);
    },
    /** Without the keys, should an agent have read one and said it. The same object when none is in it. */
    hide<T>(value: T, agents: string[]): T {
      const keys = agents.map(get).filter((key) => key !== null);
      if (keys.length === 0) return value;
      const text = JSON.stringify(value);
      return keys.some((key) => text.includes(key)) ? JSON.parse(keys.reduce((rest, key) => rest.replaceAll(key, `…${key.slice(-4)}`), text)) : value;
    },
  };
}
