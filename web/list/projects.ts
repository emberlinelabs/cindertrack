import { machineOf } from '../../protocol/machines.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { languageNow } from '../words/words.ts';

/** As a person sorts: what they put at the top themselves, then by name, capital and small letters together and 2 before 10. */
export function inOrder(projects: ProjectLine[]): ProjectLine[] {
  const { compare } = new Intl.Collator(languageNow(), { numeric: true, sensitivity: 'base' });
  const placeOf = ({ place }: ProjectLine) => place ?? Number.MAX_SAFE_INTEGER;
  return projects.toSorted((a, b) => placeOf(a) - placeOf(b) || compare(a.name, b.name) || compare(a.path, b.path));
}

/** For those that share their name on one computer: the folder above, and as many more as it takes to tell them apart. */
export function foldersAbove(projects: ProjectLine[]): Map<string, string> {
  const told = new Map<string, string>();
  for (const same of Map.groupBy(projects, ({ id, name }) => JSON.stringify([machineOf(id), name.toLowerCase()])).values()) {
    if (same.length < 2) continue;
    const above = same.map(({ id, path }) => ({ id, parts: path.split(/[\\/]/).filter(Boolean).slice(0, -1) }));
    const lastOf = (parts: string[], count: number) => parts.slice(-count).join('/');
    for (const { id, parts } of above) {
      let count = 1;
      while (count < parts.length && above.some((other) => other.id !== id && lastOf(other.parts, count) === lastOf(parts, count))) count++;
      told.set(id, lastOf(parts, count));
    }
  }
  return told;
}

/**
 * The ids in the order that has to be kept so that this one stands where it is wanted; what comes after them goes by its last use. `ids`: as they
 * stand now, the first `placed` of them by hand.
 */
export function movedTo(ids: string[], placed: number, id: string, by: 1 | -1 | 'top' | 'free'): string[] | null {
  const [from, others] = [ids.indexOf(id), ids.filter((one) => one !== id)];
  if (from < 0) return null;
  if (by === 'free') return others.slice(0, placed - 1);
  const to = by === 'top' ? 0 : from + by;
  if (to < 0 || to >= ids.length) return null;
  return others.toSpliced(to, 0, id).slice(0, Math.max(placed + Number(from >= placed && to < placed), to + 1));
}
