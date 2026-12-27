import type { Commit } from '../../protocol/git.ts';
import { plainOf } from '../../protocol/plain.ts';
import { commitFormat, readCommit } from './history.ts';
import { git, list } from './run.ts';

// shortcut: the newest 20,000 of all branches, by their first line; older ones and what a message says further down are not found. `git log --grep` could, at a second or more in large repositories.
const looked = 20_000;
const most = 8;
/** Whoever types asks again with every word. */
const fresh = 10_000;
type Read = { at: number; all: Promise<{ commit: Commit; words: string }[]> };
const kept = new Map<string, Read>();

async function read(top: string): Promise<{ commit: Commit; words: string }[]> {
  const records = list(await git(top, ['-c', 'log.showSignature=false', 'log', '-z', '--branches', '--remotes', '--no-decorate', '-n', String(looked), `--format=${commitFormat}`, '--'], { size: 64 * 1024 * 1024 }));
  return records.map((record) => {
    const commit = readCommit(record);
    return { commit, words: plainOf(`${commit.subject}\n${commit.author}`).text };
  });
}

/** The newest commits of any branch in which each of these words stands in the first line, in the name of who made it, or begins its id. */
export async function findCommits(top: string, text: string, now = Date.now()): Promise<Commit[]> {
  const wanted = plainOf(text).text.split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  for (const [one, { at }] of kept) if (now - at > fresh) kept.delete(one);
  let its = kept.get(top);
  if (!its) kept.set(top, (its = { at: now, all: read(top) }));
  const all = await its.all.catch((error) => {
    kept.delete(top);
    throw error;
  });
  const found: Commit[] = [];
  for (const { commit, words } of all) {
    if (!wanted.every((word) => words.includes(word) || (word.length >= 4 && commit.id.startsWith(word)))) continue;
    if (found.push(commit) === most) break;
  }
  return found;
}
