import { createHash, randomBytes } from 'node:crypto';
import type { Changes, FileDiff, Listed } from '../../protocol/git.ts';
import { comparedIn, type Compared } from '../git/changes.ts';
import { hunkReader } from '../git/hunks.ts';
import { changesIn } from '../git/look.ts';
import { faultIn, FarFault } from './files.ts';
import type { Reach } from './reach.ts';
import { before, between, changes, counts, difference, topOf } from './scripts.ts';

/** As many as the list of this computer has. */
const mostFiles = 500;
/** New files of which each is asked for by itself. */
const mostCounted = 100;
const largestCounted = 10 * 1024 * 1024;
const largestPicture = 20 * 1024 * 1024;
const mostSaid = 64 * 1024 * 1024;

const words = (out: Buffer) => String(out).split('\0').slice(0, -1);
const byPath = (a: Listed, b: Listed) => (a.path < b.path ? -1 : 1);

/** What Git says of a project on another computer. It only looks. */
export function gitOn(reach: Reach, root: string) {
  async function ask(script: string, lines: string[]): Promise<Buffer> {
    const { code, out, said } = await reach.ask(script, [root, ...lines], { within: 60_000, most: mostSaid });
    if (code !== 0) throw faultIn(code, said);
    return out;
  }

  return {
    /** What is different from the last commit, one row a file. Null: this is no repository, or there is no Git. */
    async changes(): Promise<(Changes & { top: string; within: string }) | null> {
      const mark = randomBytes(12).toString('hex');
      const out = await ask(changes, [mark]).catch((error) => { if (error instanceof FarFault && error.why === 'no-repository') return null; throw error; });
      if (!out) return null;
      const [facts, status, compared] = partsOf(out, mark);
      const [top = '', prefix = '', head = '', ref = '', busy = '', from = ''] = words(facts!);
      const within = prefix.replace(/\n$/, '');
      const stands = changesIn(status!);
      const all = comparedIn(words(compared!));
      const isRepository = (path: string) => path.endsWith('/');
      const fresh = stands.filter(({ kind }) => kind === 'untracked').map(({ path }) => path);
      for (const path of fresh.filter((one) => !isRepository(one))) if (!all.has(path)) all.set(path, { path, from: null, how: 'new', modes: ['000000', '100644'], id: '', added: null, removed: null, binary: false });
      const listed = [...all.values()].sort((a, b) => Number(a.how === 'new') - Number(b.how === 'new') || (a.path < b.path ? -1 : 1)).slice(0, mostFiles);
      const known = new Set(fresh);
      const counted = listed.filter(({ path }) => known.has(path)).slice(0, mostCounted).map(({ path }) => path);
      const { stamps, added } = await count(listed.map(({ path }) => path), counted);
      const conflicts = new Set(stands.filter(({ kind }) => kind === 'conflict').map(({ path }) => path));
      const staged = new Set(stands.filter((one) => one.staged).map(({ path }) => path));
      const files = listed.map((one): Listed => {
        const its = added.get(one.path) ?? one;
        return {
          path: one.path, from: one.from, how: one.how, type: typeOf(one), runs: runsOf(one), added: its.added, removed: its.removed, binary: its.binary,
          conflict: conflicts.has(one.path), staged: staged.has(one.path) || (one.from !== null && staged.has(one.from)), onlySpace: false, hit: false,
          mark: createHash('sha256').update(JSON.stringify([one.id, one.from, stamps.get(one.path) ?? null])).digest('hex').slice(0, 16),
        };
      });
      for (const path of fresh.filter(isRepository)) files.push({ path, from: null, how: 'new', type: 'repository', runs: null, added: null, removed: null, binary: false, conflict: false, staged: false, onlySpace: false, hit: false, mark: '' });
      const total = all.size + fresh.filter(isRepository).length;
      const isCounted = total === files.length && files.every((file) => file.binary || file.type === 'repository' || file.added !== null);
      const sum = (side: 'added' | 'removed') => files.reduce((sum, file) => sum + (file[side] ?? 0), 0);
      return {
        top, within, head: head || null, branch: ref.replace(/\n$/, '').replace(/^refs\/heads\//, '') || null, busy: busy || null, base: { from, branch: null, fell: false },
        files: files.sort(byPath), total, lines: isCounted ? { added: sum('added'), removed: sum('removed') } : null, 
        // In one row: which folders they lie in is not asked.
        rest: total > files.length ? [{ folder: '.', files: total - files.length }] : [],
      };
    },
    /** The folder from which all names here count. */
    top: async (): Promise<string> => String(await ask(topOf, [])),
    /** The difference of one file from the last commit; its names as `changes` has them. */
    async diff(path: string, from: string | null = null): Promise<FileDiff[]> {
      const reader = hunkReader();
      reader.read(await ask(difference, [path, from ?? '']));
      // One that Git does not know is compared with nothing at all, and has the name it was given there.
      return reader.end().map((one) => ({ ...one, path: one.path.replace(/^\.\//, '') }));
    },
    /** A file as it was in the last commit. */
    before: (path: string): Promise<Buffer> => ask(before, [path, String(largestPicture)]),
  };

  async function count(all: string[], fresh: string[]) {
    const [stamps, added] = [new Map<string, string>(), new Map<string, Pick<Compared, 'added' | 'removed' | 'binary'>>()];
    const joined = (names: string[]) => names.filter((name) => !name.includes(between)).join(between);
    if (all.length === 0) return { stamps, added };
    const out = await ask(counts, [joined(all), joined(fresh), String(largestCounted)]);
    const end = out.indexOf(0);
    for (const line of String(out.subarray(0, end)).split('\n')) { const [, stamp, name] = /^(\S+) ([\s\S]+)$/.exec(line) ?? []; if (name) stamps.set(name, stamp!); }
    // For each: how many came, how many went, no name, and then the two names.
    const said = words(out.subarray(end + 1));
    for (let at = 0; at + 2 < said.length; at += 3) {
      const [plus = '', minus = ''] = said[at]!.split('\t');
      added.set(said[at + 2]!.replace(/^\.\//, ''), plus === '-' ? { added: null, removed: null, binary: true } : { added: Number(plus), removed: Number(minus), binary: false });
    }
    return { stamps, added };
  }
}
export type FarGit = ReturnType<typeof gitOn>;

/** What stands between the marks. */
function partsOf(out: Buffer, mark: string): Buffer[] {
  const [first, second] = [out.indexOf(`${mark}\0`), out.lastIndexOf(`${mark}\0`)];
  return [out.subarray(0, first), out.subarray(first + mark.length + 1, second), out.subarray(second + mark.length + 1)];
}
const typeOf = ({ modes, how }: Compared): Listed['type'] => (modes.includes('160000') ? 'submodule' : (how === 'delete' ? modes[0] : modes[1]) === '120000' ? 'link' : 'file');
const runsOf = ({ modes }: Compared): boolean | null => (modes[0] !== modes[1] && modes.every((mode) => mode.startsWith('100')) ? modes[1] === '100755' : null);
