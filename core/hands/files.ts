import { createHash } from 'node:crypto';
import type { Reach } from './reach.ts';
import { codes, list, read, write, type Why } from './scripts.ts';

/** Nothing was done over there, for this reason. `real`: where the path really leads, where that is why. */
export class FarFault extends Error {
  why: Why | 'failed';
  real: string;
  constructor(why: Why | 'failed', real: string, said = '') {
    super(said || why);
    this.why = why;
    this.real = real;
  }
}

/** A file as it was read. */
export interface FarFile {
  /** Its real place, links followed. */
  real: string;
  size: number;
  /** When it was changed last, in milliseconds since 1970. 0: nobody said. */
  time: number;
  bytes: Buffer;
  hash: string;
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const names = new Map<number, Why>(Object.entries(codes).map(([why, code]) => [code, why as Why]));
/** Why a script that ended with this code did nothing. */
export const faultIn = (code: number, said: string): FarFault => new FarFault(names.get(code) ?? 'failed', placeIn(said).real, said.replace(/^ct-is [\s\S]*?\nct-end$/m, '').trim());
/** What a script says of the file it is about. */
export function placeIn(said: string): { size: number; time: number; real: string } {
  const [, size = '0', time = '0', real = ''] = /^ct-is (\d+) (\d+) ([\s\S]*?)\nct-end$/m.exec(said) ?? [];
  return { size: Number(size), time: Number(time) * 1000, real };
}

/** What lies in a folder. Of a link: what it leads to, if that lies in the project; `other` for all others. */
export interface FarEntry {
  name: string;
  kind: 'folder' | 'file' | 'other';
  /** A folder that holds a repository. */
  repository: boolean;
  /** A folder the person may not open there. */
  closed: boolean;
  link: { to: string; opens: boolean } | null;
}
const kinds: Record<string, FarEntry['kind']> = { d: 'folder', g: 'folder', x: 'folder', f: 'file', o: 'other' };

function entriesIn(out: Buffer): FarEntry[] {
  const words = String(out).split('\0');
  const entries: FarEntry[] = [];
  for (let at = 0; at < words.length - 1; at++) {
    const [letter = '', name] = [words[at]![0], words[at]!.slice(1)];
    const isLink = letter !== letter.toLowerCase();
    const kind = kinds[letter.toLowerCase()] ?? 'other';
    entries.push({ name, kind, repository: letter.toLowerCase() === 'g', closed: letter.toLowerCase() === 'x', link: isLink ? { to: words[++at] ?? '', opens: letter !== 'L' } : null });
  }
  return entries;
}

/** More is not read as a whole. */
export const largest = 10 * 1024 * 1024;

export type FarFiles = ReturnType<typeof filesOn>;

/** The files of a project on another computer. `agreed`: the one place outside of it that the person said yes to. */
export function filesOn(reach: Reach, root: string) {
  async function ask(script: string, lines: string[], body?: Buffer) {
    const { code, out, said } = await reach.ask(script, [root, ...lines], { body, within: 120_000, most: 2 * largest });
    if (code !== 0) throw faultIn(code, said);
    return { out, ...placeIn(said) };
  }
  return {
    root,
    /** `real`: where the folder really lies. */
    async list(path: string, agreed = ''): Promise<{ real: string; entries: FarEntry[] }> {
      const { out, real } = await ask(list, [path, agreed]);
      return { real, entries: entriesIn(out) };
    },
    async read(path: string, agreed = ''): Promise<FarFile> {
      const { out, ...its } = await ask(read, [path, agreed, String(largest)]);
      return { ...its, bytes: out, hash: hashOf(out) };
    },
    /** `was`: what is there now, null for a new file. It is written whole, or not at all when something else is there. */
    async write(path: string, bytes: Buffer, was: Pick<FarFile, 'hash'> | null, agreed = ''): Promise<FarFile> {
      const hash = hashOf(bytes);
      const { real } = await ask(write, [path, agreed, was?.hash ?? '', hash, String(bytes.length)], bytes);
      return { real, size: bytes.length, time: Date.now(), bytes, hash };
    },
  };
}
