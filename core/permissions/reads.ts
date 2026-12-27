import { statSync } from 'node:fs';
import path from 'node:path';

import { isGuarded, realPlace } from '../../adapters/guarded.ts';
import { isOpenBelow, searches, type Given, type Search } from './search.ts';
import { partsOf } from './shell.ts';

/**
 * Commands that only read inside the project. Whatever is not named here is no reading: a program, an option, a place. Left out with a reason are
 * options that write (`sort -o`), run something (`find -exec`, `rg --pre`), wait for ever (`tail -f`) or follow links out of the project (`grep -R`).
 */
interface Reading {
  /** Letters that may stand behind one "-", together too. */
  flags?: string;
  /** Letters with a value, in the same word or the next. */
  values?: string;
  long?: readonly string[];
  /** Those of `long` that take the next word when no "=" follows. All of them have to stand here where `first` is given. */
  takes?: readonly string[];
  /** Those that do so only in some versions of the program. */
  either?: readonly string[];
  /** So many of its other words are no places, such as what `grep` looks for. A flag that brings it itself takes one away. */
  first?: { count: number; unless?: string };
  /** No more places than this. */
  most?: number;
  /** None of its words is a place. */
  says?: true;
  /** Only files: of folders it would also follow the links in them. */
  files?: true;
  /** What it opens below a folder, by its options: null when it does not go through folders. */
  through?: (given: Given) => Search | null;
}
const context = { values: 'ABCme', first: { count: 1, unless: 'e' }, through: searches.grep } as const;
const programs: Record<string, Reading> = {
  pwd: {}, true: {}, echo: { says: true }, tr: { says: true }, basename: { says: true }, dirname: { says: true }, which: { says: true },
  ls: { flags: 'aAlhrtS1RFdGpnisotucmxgkT', long: ['all', 'almost-all', 'human-readable', 'recursive', 'reverse', 'color', 'classify', 'directory', 'sort', 'time', 'size', 'inode'] },
  cat: { flags: 'nbsvetETA', long: ['number', 'number-nonblank', 'show-all', 'show-ends', 'show-tabs', 'squeeze-blank'] },
  head: { flags: 'qv0123456789', values: 'nc', long: ['lines', 'bytes', 'quiet', 'verbose'] },
  tail: { flags: 'qvr0123456789', values: 'nc', long: ['lines', 'bytes', 'quiet', 'verbose'] },
  wc: { flags: 'lwcmL', long: ['lines', 'words', 'bytes', 'chars'] },
  nl: { flags: 'p', values: 'bnsvw' },
  file: { flags: 'bi', long: ['brief', 'mime', 'mime-type'] },
  stat: { flags: 'xn', values: 'c', long: ['format', 'printf'] },
  du: { flags: 'shackm', values: 'd', long: ['summarize', 'human-readable', 'max-depth', 'all', 'total'] },
  tree: { flags: 'adfiFCpshD', values: 'LIP', long: ['dirsfirst', 'noreport', 'gitignore', 'prune'] },
  grep: { ...context, flags: 'rinlcowvEFGPHhqsxIL', takes: ['include', 'exclude', 'exclude-dir', 'max-count', 'after-context', 'before-context'], either: ['context'], long: ['include', 'exclude', 'exclude-dir', 'color', 'line-number', 'ignore-case', 'count', 'files-with-matches', 'files-without-match', 'recursive', 'extended-regexp', 'fixed-strings', 'word-regexp', 'only-matching', 'no-messages', 'with-filename', 'no-filename', 'max-count', 'context', 'after-context', 'before-context', 'invert-match'] },
  rg: { flags: 'nilcowvFSsuNHIUPp', values: 'ABCmegtTMj', first: { count: 1, unless: 'e' }, through: searches.rg, takes: ['glob', 'iglob', 'type', 'type-not', 'max-count', 'context', 'after-context', 'before-context', 'color', 'max-depth', 'max-columns', 'sort'], long: ['files', 'hidden', 'no-ignore', 'glob', 'iglob', 'type', 'type-not', 'max-count', 'context', 'after-context', 'before-context', 'line-number', 'no-line-number', 'ignore-case', 'case-sensitive', 'smart-case', 'files-with-matches', 'files-without-match', 'count', 'count-matches', 'multiline', 'pcre2', 'json', 'stats', 'heading', 'no-heading', 'color', 'max-depth', 'max-columns', 'sort', 'word-regexp', 'fixed-strings', 'only-matching', 'no-messages', 'with-filename', 'no-filename', 'invert-match', 'trim', 'vimgrep'] },
  sort: { flags: 'nrufbghVsdiM', values: 'kt', long: ['numeric-sort', 'reverse', 'unique', 'key', 'field-separator', 'human-numeric-sort', 'version-sort'] },
  uniq: { flags: 'cdui', most: 1, long: ['count', 'repeated', 'unique', 'ignore-case'] },
  cut: { flags: 's', values: 'dfcb', long: ['delimiter', 'fields', 'characters'] },
  diff: { files: true, flags: 'uqbBwiaysp', values: 'U', long: ['unified', 'brief', 'side-by-side', 'ignore-all-space', 'ignore-space-change', 'ignore-blank-lines', 'color'] },
  jq: { flags: 'rcesSMCanj', first: { count: 1 }, takes: ['indent'], long: ['raw-output', 'compact-output', 'exit-status', 'sort-keys', 'slurp', 'null-input', 'tab', 'indent'] },
};

const history = ['oneline', 'stat', 'shortstat', 'numstat', 'name-only', 'name-status', 'graph', 'decorate', 'all', 'branches', 'tags', 'remotes', 'no-merges', 'merges', 'author', 'since', 'until', 'after', 'before', 'grep', 'format', 'pretty', 'max-count', 'skip', 'patch', 'no-patch', 'cached', 'staged', 'word-diff', 'unified', 'ignore-all-space', 'ignore-space-change', 'ignore-blank-lines', 'color', 'no-color', 'abbrev-commit', 'first-parent', 'follow', 'reverse', 'date', 'summary', 'minimal', 'diff-filter', 'find-renames', 'no-renames', 'full-index', 'raw', 'exit-code', 'quiet', 'left-right', 'count', 'merge-base', 'no-ext-diff', 'no-textconv', 'full-history', 'no-prefix', 'relative', 'function-context'];
// The digits behind `-U`, `-M` and `-C` stand in the same word.
const changes: Reading = { flags: 'pswbizcRWUMC0123456789', values: 'nSGL', long: history };
const ofGit: Record<string, Reading> = {
  status: { flags: 'sbvzunormal', long: ['short', 'branch', 'porcelain', 'untracked-files', 'ignored', 'long', 'verbose', 'no-renames'] },
  log: changes, diff: changes, show: changes, 'rev-list': changes, 'diff-tree': { ...changes, flags: `${changes.flags}rt` },
  blame: { flags: 'weslMC0123456789', values: 'L', long: ['date', 'porcelain', 'line-porcelain'] },
  branch: { flags: 'arv', most: 0, long: ['all', 'remotes', 'verbose', 'show-current', 'list', 'sort', 'format', 'merged', 'no-merged'] },
  tag: { flags: 'ln', most: 0, long: ['list', 'sort', 'format'] },
  'rev-parse': { long: ['abbrev-ref', 'short', 'show-toplevel', 'show-prefix', 'verify', 'quiet', 'git-dir', 'is-inside-work-tree', 'symbolic-full-name'] },
  'ls-files': { flags: 'cmdosz', long: ['cached', 'modified', 'deleted', 'others', 'stage', 'exclude-standard', 'error-unmatch', 'full-name'] },
  'ls-tree': { flags: 'rtdlz', long: ['name-only', 'long', 'full-tree'] },
  'cat-file': { flags: 'pts' }, 'merge-base': { long: ['is-ancestor', 'fork-point', 'all'] }, describe: { long: ['tags', 'always', 'abbrev', 'long', 'all', 'exact-match'] },
};
/** A word more says what these read. */
const pairs: Record<string, Record<string, Reading>> = { stash: { list: { flags: 'p', long: ['oneline', 'stat', 'format'] }, show: changes }, remote: { '-v': { most: 0 }, 'get-url': { says: true } }, worktree: { list: { flags: 'v', long: ['porcelain', 'verbose'], most: 0 } } };

const find = {
  alone: new Set(['-not', '!', '-o', '-or', '-a', '-and', '(', ')', '-empty', '-print', '-print0', '-prune', '-depth', '-ls']),
  withValue: new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-regex', '-iregex', '-type', '-maxdepth', '-mindepth', '-size', '-mtime', '-mmin', '-ctime', '-cmin', '-atime', '-amin', '-perm']),
};

/** Files that hold keys by their name. Whoever wants to see one asks. */
const holdsKeys = (place: string) => place.split(/[\\/:]/).some((name) => (/^\.env(?:\.|$)/i.test(name) && !/\.(?:example|sample|template|dist)$/i.test(name)) || /\.(?:pem|key|p12|pfx|keystore|jks)$|^id_(?:rsa|dsa|ecdsa|ed25519)$|^\.(?:npmrc|netrc|pgpass|git-credentials|htpasswd)$|^credentials(?:\.\w+)?$|^secrets?\.\w+$/i.test(name));

export interface Where {
  /** Where the command runs. */
  folder: string;
  /** What it may read: the folder of the chat. */
  project: string;
  /** Places nobody may read without being asked, by the person's own rules. */
  isClosed(place: string): boolean;
  /** Whether reading with Git would start nothing there that the repository brings along. Asked last, for it takes a moment. */
  gitIsQuiet(folder: string): boolean;
}

/** The real place of a word, as seen from the project. Null: outside, or nobody can say where. */
function within({ folder, project }: Where, word: string): string | null {
  const root = realPlace(project);
  const place = realPlace(path.resolve(folder, word));
  if (root === null || place === null) return null;
  const way = path.relative(root, place);
  return way === '..' || way.startsWith(`..${path.sep}`) || path.isAbsolute(way) ? null : way;
}
function mayRead(where: Where, word: string): boolean {
  // Without a folder of its own a program works where the shell is, which nobody tells us of all of them.
  if (word.split('/').includes('..')) return false;
  const way = within(where, word);
  return way !== null && !isGuarded(way) && !holdsKeys(way) && !holdsKeys(word) && !where.isClosed(path.resolve(where.folder, word));
}

/** Code that is called like a key holds none as a rule, and with one such file every search through the project would ask. */
const isCode = (name: string) => /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|php|cs|c|cc|cpp|h)$/i.test(name);

function reads(where: Where, args: string[], { flags = '', values = '', long = [], takes, either, first, most = Infinity, says, files, through }: Reading): boolean {
  if (says) return args.every((arg) => !arg.startsWith('--') || arg === '--');
  const places: string[] = [];
  const given: [name: string, value?: string][] = [];
  let isOver = false;
  let leadsWith = first?.count ?? 0;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    if (isOver || arg === '-' || !arg.startsWith('-')) places.push(arg);
    else if (arg === '--') isOver = true;
    else if (arg.startsWith('--')) {
      const [name = '', ...value] = arg.slice(2).split('=');
      if (!long.includes(name)) return false;
      // Without this the value would stand for what is looked for, and nobody would look at the places behind it.
      if (takes?.includes(name) && value.length === 0) {
        if (args[++at]?.startsWith('-') !== false) return false;
        value.push(args[at]!);
      } else if (either?.includes(name) && value.length === 0) return false;
      given.push([name, value.length > 0 ? value.join('=') : undefined]);
      // Then every word is a place.
      if (arg === '--files') leadsWith = 0;
      // Of the others nobody says here whether they take the next word; then that word is looked at as a place, which is stricter.
    } else {
      for (let sign = 1; sign < arg.length; sign++) {
        const letter = arg[sign]!;
        if (values.includes(letter)) {
          if (letter === first?.unless) leadsWith = 0;
          // An option there means that this program sees it otherwise than we do.
          if (sign === arg.length - 1 && args[++at]?.startsWith('-') !== false) return false;
          given.push([letter, arg.slice(sign + 1) || args[at]]);
          break;
        }
        if (!flags.includes(letter)) return false;
        given.push([letter]);
      }
    }
  }
  const open = places.slice(leadsWith);
  if (open.length > most || !open.every((place) => place === '-' || (mayRead(where, place) && !(files && isFolder(path.resolve(where.folder, place)))))) return false;
  const search = through?.(given);
  return !search || (open.length > 0 ? open : ['.']).every((place) => {
    if (place === '-') return true;
    const from = path.resolve(where.folder, place);
    const above = within(where, place) ?? '';
    return isOpenBelow(where.project, from, search, (its, isFolder) => {
      const way = path.join(above, path.relative(from, its));
      return where.isClosed(its) || (!isFolder && holdsKeys(isCode(way) ? path.dirname(way) : way));
    });
  });
}
const isFolder = (place: string) => statSync(place, { throwIfNoEntry: false })?.isDirectory() ?? false;

function findReads(where: Where, args: string[]): boolean {
  const begin = args.findIndex((arg) => /^[-!(]/.test(arg));
  const places = begin < 0 ? args : args.slice(0, begin);
  for (let at = places.length; at < args.length; at++) {
    if (find.withValue.has(args[at]!)) at++;
    else if (!find.alone.has(args[at]!)) return false;
  }
  return places.every((place) => mayRead(where, place));
}

function gitReads(where: Where, given: string[]): boolean {
  const args = given[0] === '--no-pager' ? given.slice(1) : given;
  const [what = '', more = ''] = args;
  const pair = Object.hasOwn(pairs, what) && Object.hasOwn(pairs[what]!, more) ? pairs[what]![more] : undefined;
  const known = pair ?? (Object.hasOwn(ofGit, what) ? ofGit[what] : undefined);
  return known !== undefined && reads(where, args.slice(pair ? 2 : 1), known);
}

/** All of this line only reads, and only inside the project. */
export function onlyReads(line: string, where: Where): boolean {
  const parts = partsOf(line);
  if (!parts || within(where, '.') === null) return false;
  const isReading = parts.every(({ words: [program, ...args], hasPattern }) => {
    // A pattern stands for names of files, and one of those may read like an option.
    if (hasPattern) return false;
    if (program === 'git') return gitReads(where, args);
    if (program === 'find') return findReads(where, args);
    if (program === 'jq' && args.some((arg) => /\$ENV|\b(?:include|import|env)\b/.test(arg))) return false;
    return Object.hasOwn(programs, program!) && reads(where, args, programs[program!]!);
  });
  return isReading && (!parts.some(({ words }) => words[0] === 'git') || where.gitIsQuiet(where.folder));
}
