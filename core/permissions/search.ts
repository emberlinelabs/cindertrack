import { existsSync, readdirSync, readFileSync, realpathSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isWithin } from '../../adapters/fence.ts';
import { gitOf } from '../fence.ts';

/** Which files below a folder a search opens: `grep -r`, `rg`. In doubt it is one more than it does, never one fewer. */
export interface Search {
  /** Also what is hidden, and what Git ignores. */
  isAll: boolean;
  /** Patterns for names; none: every name. */
  only: string[];
  /** Folders with these names are left out. */
  but: string[];
}
/** The options of a command as they were given, each with its value. */
export type Given = readonly (readonly [name: string, value?: string])[];

const valuesOf = (given: Given, ...names: string[]) => given.flatMap(([name, value]) => (names.includes(name) ? [value ?? '*'] : []));
export const searches: Record<string, (given: Given) => Search | null> = {
  // With an `--exclude` before it an `--include` leaves nothing out any more.
  grep: (given) => (valuesOf(given, 'r', 'recursive').length === 0 ? null : { isAll: true, only: valuesOf(given, 'exclude').length > 0 ? [] : valuesOf(given, 'include'), but: valuesOf(given, 'exclude-dir') }),
  rg: (given) => {
    if (valuesOf(given, 'files').length > 0) return null;
    // A pattern that names a file also finds it where it is hidden or ignored.
    const only = valuesOf(given, 'g', 'glob', 'iglob').filter((glob) => !glob.startsWith('!')).map((glob) => glob.slice(glob.lastIndexOf('/') + 1));
    // A file of settings may say that it opens everything.
    return { isAll: only.length > 0 || Boolean(process.env.RIPGREP_CONFIG_PATH) || valuesOf(given, 'u', 'hidden', 'no-ignore').length > 0, only, but: [] };
  },
};

/** Null for one that is not understood: then every name may be meant. */
const patternOf = (glob: string): RegExp | null =>
  /^(?:[\w.*?-]|\{[\w.*?,-]+\}|\[\w+\])+$/.test(glob) ? new RegExp(`^(?:${glob.replace(/[.*?{},]/g, (sign) => ({ '.': '\\.', '*': '.*', '?': '.', '{': '(?:', '}': ')', ',': '|' })[sign]!)})$`, 'i') : null;

function linesOf(file: string): string[] {
  try {
    return readFileSync(file, 'utf8').split(/\r?\n/);
  } catch {
    // There is none.
    return [];
  }
}
const ignoring = ['.gitignore', '.ignore', '.rgignore'];
const nothing = { here: [], below: [], back: [] };
const plainName = (line: string) => line.replaceAll('/', '');
/** A name that is taken back. */
interface Back {
  name: RegExp | null;
  /** Only a folder: the line ends in "/". */
  isFolder: boolean;
}
/**
 * What a "!" in these lines takes back: from what is left out, and from what is hidden.
 * shortcut: only the last part of a line is read, so `!src/main/**` takes back everything everywhere and asks more often than it must; read whole lines when that is a bother.
 */
const takenBack = (lines: string[]): Back[] =>
  lines.filter((line) => line.startsWith('!')).map((line) => {
    const way = line.slice(1).trim();
    return { name: patternOf(way.replace(/\/+$/, '').replace(/^.*\//, '')), isFolder: way.endsWith('/') };
  });

/** `info/exclude` of the repository that begins here, also where this is only one of its worktrees. */
function excludedIn(folder: string): string[] {
  try {
    const git = existsSync(path.join(folder, '.git')) ? gitOf(folder) : null;
    return git ? linesOf(path.join(git.shared, 'info', 'exclude')) : [];
  } catch {
    // It leads to no repository, so there is none that Git or rg could ask.
    return [];
  }
}
/** What the person has Git leave out everywhere. */
function excludedEverywhere(): string[] {
  const settings = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'git');
  const named = [path.join(homedir(), '.gitconfig'), path.join(settings, 'config')].flatMap(linesOf).flatMap((line) => /^\s*excludesfile\s*=\s*"?(.+?)"?\s*$/i.exec(line)?.[1] ?? []);
  return [path.join(settings, 'ignore'), ...named.map((file) => file.replace(/^~(?=\/)/, homedir()))].flatMap(linesOf);
}

/**
 * What the files in a folder say to rg. Folders that a `.gitignore` names in plain words: `here` only beside it, `below` in all it holds. `back`: what
 * a "!" takes back, also of what a file above leaves out; a `.ignore` or `.rgignore` does that to every `.gitignore`.
 * `leavesOut`: what a `.gitignore` leaves out counts only where it is sure that rg asks it; what it takes back counts always.
 */
function saidIn(folder: string, leavesOut: boolean): { here: string[]; below: string[]; back: Back[] } {
  const [git = [], ...others] = ignoring.map((name) => linesOf(path.join(folder, name)));
  const names = leavesOut ? git.filter((line) => /^\/?[\w.-]+\/?$/.test(line)) : [];
  return {
    here: names.filter((name) => name.startsWith('/')).map(plainName),
    below: names.filter((name) => !name.startsWith('/')).map(plainName),
    back: takenBack([git, ...others, excludedIn(folder)].flat()),
  };
}
const foldersAbove = (folder: string): string[] => (path.dirname(folder) === folder ? [] : [path.dirname(folder), ...foldersAbove(path.dirname(folder))]);
const realOf = (place: string): string => {
  try {
    return realpathSync(place);
  } catch {
    return place;
  }
};

/** Looked at for one question, while everything else waits. */
export const mostLookedThrough = 20_000;

/**
 * Whether a search through this folder of the project opens nothing that is shut. Links are not followed, as neither program does.
 * shortcut: Git's own folder is not looked into, though its config may hold an address with a password, ask there too when it is no longer in nearly every project.
 */
export function isOpenBelow(project: string, place: string, { isAll, only, but }: Search, isShut: (place: string, isFolder: boolean) => boolean): boolean {
  const patterns = only.map(patternOf);
  const fits = (name: string, some: (RegExp | null)[]) => some.some((pattern) => pattern === null || pattern.test(name));
  // Without a repository rg does not ask a `.gitignore`, and in one that lies within another only those of its own.
  const asksGit = !isAll && existsSync(path.join(project, '.git'));
  // Through a link rg goes by where it leads to.
  const real = realOf(place);
  const isLink = real !== path.join(realOf(project), path.relative(project, place));
  const above: ReturnType<typeof saidIn>[] = [];
  let isSameRepository = asksGit && !isLink && (place === project || !existsSync(path.join(place, '.git')));
  if (!isAll) for (const folder of foldersAbove(place)) {
    above.push(saidIn(folder, isSameRepository && isWithin(project, folder)));
    if (existsSync(path.join(folder, '.git'))) isSameRepository = false;
  }
  if (!isAll && isLink) for (const folder of foldersAbove(real)) above.push(saidIn(folder, false));
  const back = isAll ? [] : [...takenBack(excludedEverywhere()), ...above.flatMap((one) => one.back)];
  const left = [{ folder: place, inherited: above.flatMap(({ below }) => below), back }];
  let seen = 0;
  for (const { folder, inherited, back } of left) {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      // A file, which was looked at by its name, or nothing that could be opened.
      continue;
    }
    const names = entries.map(({ name }) => name.toLowerCase());
    const isRepository = names.includes('.git');
    const said = isAll || !(isRepository || ignoring.some((name) => names.includes(name))) ? nothing : saidIn(folder, asksGit);
    const below = [...(isRepository ? [] : inherited), ...said.below];
    const taken = [...back, ...said.back];
    const leftOut = new Set([...but, ...said.here, ...below]);
    for (const entry of entries) {
      if (++seen > mostLookedThrough) return false;
      const { name } = entry;
      if (name === '.git' || entry.isSymbolicLink()) continue;
      if (((!isAll && name.startsWith('.')) || (entry.isDirectory() && leftOut.has(name))) && !taken.some((one) => (!one.isFolder || entry.isDirectory()) && fits(name, [one.name]))) continue;
      const at = path.join(folder, name);
      if ((entry.isDirectory() || patterns.length === 0 || fits(name, patterns)) && isShut(at, entry.isDirectory())) return false;
      if (entry.isDirectory()) left.push({ folder: at, inherited: below, back: taken });
    }
  }
  return true;
}
