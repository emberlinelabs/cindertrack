import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { RunError, wordsOf } from './run.ts';
import { trueGit } from './true-git.ts';

/**
 * What a repository has Git start: its config can name programs, and its folder `hooks` holds some. Neither comes with a clone, but both do
 * with a folder somebody sends. Nobody's Git asks before it runs them, so each Git of ours is told to leave out what the person has not agreed
 * to for this repository. What the person's own config names is theirs and stays.
 */
export interface Named {
  /** Stands for exactly what runs: another command, or another text of a hook, is another one. */
  id: string;
  /** Such as `core.fsmonitor`, or `pre-commit`. */
  name: string;
  runs: string;
  /** Where it stands, if that is not this repository. */
  file?: string;
}
/** `look` only reads. `act` is the person's wish: with their yes it does as their own Git would. */
export type How = 'look' | 'act';

/** Keys, in Git's own spelling, whose value is a command, or decides which one is run (`git help config`). */
const keys = /^(?:core\.(?:fsmonitor|hookspath|sshcommand|gitproxy|askpass|alternaterefscommand)|diff\.(?:external|.+\.(?:command|textconv))|filter\..+\.(?:clean|smudge|process)|merge\..+\.driver|credential\.(?:.+\.)?helper|remote\..+\.(?:uploadpack|receivepack|vcs)|gpg\.(?:.+\.)?(?:program|defaultkeycommand)|hook\..+\.(?:command|event)|protocol\.(?:.+\.)?allow|gc\.recentobjectshook|submodule\..+\.update|lfs\.(?:customtransfer|extension)\..+|lfs\.(?:.+\.)?standalonetransferagent)$/s;

/** What does no harm in the place of a command, where Git's own way is not simply another value. */
function harmless(key: string): string {
  const last = key.slice(key.lastIndexOf('.') + 1);
  if (key === 'core.fsmonitor') return 'false';
  if (key === 'core.hookspath') return '/dev/null';
  if (key === 'core.sshcommand') return process.env.GIT_SSH ?? 'ssh';
  if (key === 'core.alternaterefscommand') return 'true';
  // It prints the file as it is.
  if (last === 'textconv') return 'cat';
  if (last === 'driver') return 'git merge-file --marker-size=%L %A %O %B';
  if (last === 'uploadpack') return 'git-upload-pack';
  if (last === 'receivepack') return 'git-receive-pack';
  if (key === 'gpg.x509.program') return 'gpgsm';
  if (key === 'gpg.ssh.program') return 'ssh-keygen';
  if (last === 'program') return 'gpg';
  if (last === 'allow') return 'never';
  if (last === 'update') return 'checkout';
  return '';
}

type Entry = { scope: string; key: string; value: string };
interface Config {
  /** From the repository, which name a program. */
  named: Entry[];
  /** The person's own for the same keys. */
  own: Entry[];
  /** Addresses of servers that are folders on this computer, as they are written. */
  near: string[];
}

/** `parts`: the key and its value, or the name of a hook and its text. */
export const idOf = (...parts: string[]) => createHash('sha256').update(JSON.stringify(['git', ...parts])).digest('hex').slice(0, 32);
const isSwitch = (value: string) => /^(?:true|false|yes|no|on|off|0|1|)$/i.test(value);

/** `own` and `shared` are the same but for a worktree. */
interface Repository {
  top: string;
  own: string;
  shared: string;
  /** Its files lie open in a folder, where a clone can have put them. */
  isOpen?: true;
}

/** Where a path leads that a file of Git names, sign for sign as Git reads it: a space at its end counts, and ".." goes up from where a link leads. */
const namedIn = (file: string, from: string, before = ''): string => leadTo(from, readFileSync(file, 'utf8').slice(before.length).replace(/[\r\n]+$/, ''));
const leadTo = (from: string, to: string): string => realpathSync.native(path.isAbsolute(to) ? to : `${from}/${to}`);

/** Whether Git takes a folder for a repository; from one it does not take it goes on up. */
function isRepository(at: string): boolean {
  try {
    const common = path.join(at, 'commondir');
    const shared = existsSync(common) ? namedIn(common, at) : at;
    for (const one of ['objects', 'refs']) accessSync(path.join(shared, one), constants.X_OK);
    const head = path.join(at, 'HEAD');
    return leadsTo(head)?.startsWith('refs/') || /^(?:ref:\s*refs\/|[0-9a-f]{40})/i.test(readFileSync(head, 'utf8'));
  } catch {
    return false;
  }
}
const leadsTo = (link: string): string | null => {
  try {
    return readlinkSync(link);
  } catch {
    return null;
  }
};
const sharedOf = (own: string): string => {
  const common = path.join(own, 'commondir');
  return existsSync(common) ? namedIn(common, own) : realpathSync(own);
};

/** Null: no repository. */
function placesOf(asked: string): Repository | null {
  // Git goes up from where the folder really is, not from where a link to it lies.
  const folder = existsSync(asked) ? realpathSync(asked) : asked;
  for (let top = folder; ; top = path.dirname(top)) {
    const at = path.join(top, '.git');
    const there = statSync(at, { throwIfNoEntry: false });
    try {
      if (there && (!there.isDirectory() || isRepository(at))) {
        const own = there.isDirectory() ? at : namedIn(at, top, 'gitdir: ');
        return { top, own, shared: sharedOf(own) };
      }
      if (isRepository(top)) return { top, own: top, shared: sharedOf(top), isOpen: true };
    } catch {
      // A worktree whose repository was moved away: Git says so itself.
      return null;
    }
    if (path.dirname(top) === top) return null;
  }
}

const stampOf = (file: string): string => {
  const there = statSync(file, { bigint: true, throwIfNoEntry: false });
  return there ? `${file} ${there.mtimeNs} ${there.ctimeNs} ${there.size} ${there.ino}` : file;
};
const stampsOf = (files: Iterable<string>) => [...files].map(stampOf).join('\n');

/** Kept as long as none of the files it came from is another one. */
const configs = new Map<string, { files: Set<string>; stamp: string; config: Promise<Config> }>();
const mostConfigs = 2_000;

function configOf({ top, own, shared, isOpen }: Repository): Promise<Config> {
  const kept = configs.get(own);
  if (kept && stampsOf(kept.files) === kept.stamp) return kept.config;
  const home = process.env.HOME ?? homedir();
  const usual = [path.join(shared, 'config'), path.join(own, 'config.worktree'), process.env.GIT_CONFIG_GLOBAL ?? path.join(home, '.gitconfig'), path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'git/config')];
  const files = new Set(usual);
  const next = { files, stamp: stampsOf(files), config: Promise.resolve<Config>({ named: [], own: [], near: [] }) };
  next.config = readConfig(top, isOpen ? own : null).then(({ entries, origins }) => {
    for (const file of origins) if (!files.has(file)) (files.add(file), (next.stamp += `\n${stampOf(file)}`));
    const mine = (scope: string) => scope === 'local' || scope === 'worktree';
    // What is included may be empty or missing now, and then nothing tells when it comes.
    if (entries.some(({ scope, key }) => mine(scope) && key.startsWith('include'))) configs.delete(own);
    const programs = entries.filter(({ key }) => keys.test(key));
    return { named: programs.filter(({ scope, key, value }) => mine(scope) && !(key === 'core.fsmonitor' && isSwitch(value)) && !(key.startsWith('submodule.') && !value.startsWith('!'))), own: programs.filter(({ scope }) => !mine(scope)), near: nearIn(entries) };
  });
  next.config.catch(() => configs.delete(own));
  if (configs.size > mostConfigs) configs.clear();
  configs.set(own, next);
  return next.config;
}

const listing = ['config', '--list', '--includes', '--show-scope', '--show-origin', '-z'];
function listingIn(folder: string, open: string | null): { cwd: string; env: NodeJS.ProcessEnv; maxBuffer: number } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(?!CONFIG|SSH|EXEC_PATH|CEILING)/.test(name) && name !== 'GIT_CONFIG_PARAMETERS'));
  if (open !== null) env.GIT_DIR = open;
  return { cwd: folder, env, maxBuffer: 64 * 1024 * 1024 };
}

/** Reading the config starts nothing, whatever stands in it. */
function readConfig(folder: string, open: string | null): Promise<{ entries: Entry[]; origins: string[] }> {
  return new Promise((resolve, reject) => {
    execFile(trueGit(), listing, listingIn(folder, open), (error, printed, said) => {
      if (error) return reject(new RunError('git config', error.code === 'ENOENT' ? 'no-program' : 'failed', typeof error.code === 'number' ? error.code : null, wordsOf(Buffer.from(said))));
      resolve(entriesIn(folder, printed));
    });
  });
}

function entriesIn(folder: string, printed: string): { entries: Entry[]; origins: string[] } {
  const parts = printed.split('\0');
  const entries: Entry[] = [];
  const origins = new Set<string>();
  for (let at = 0; at + 2 < parts.length; at += 3) {
    const [scope, origin, line] = parts.slice(at, at + 3) as [string, string, string];
    const cut = line.indexOf('\n');
    entries.push({ scope, key: cut < 0 ? line : line.slice(0, cut), value: cut < 0 ? '' : line.slice(cut + 1) });
    if (origin.startsWith('file:')) origins.add(path.resolve(folder, origin.slice('file:'.length)));
  }
  return { entries, origins: [...origins] };
}

/**
 * Whether an agent's own Git may look there (`status`, `diff`, `log`) and start nothing that the repository brings along and nobody agreed to. Said at
 * once, for it is asked while an agent waits in the middle of a transaction: about 10 ms. With a repository inside it is no.
 */
export function isQuietAt(folder: string): boolean {
  try {
    const places = placesOf(folder);
    // Then Git itself says that there is none.
    if (!places) return true;
    const { entries } = entriesIn(folder, execFileSync(trueGit(), listing, { ...listingIn(places.top, places.isOpen ? places.own : null), encoding: 'utf8', timeout: 2_000, stdio: ['ignore', 'pipe', 'ignore'] }));
    const isIts = ({ scope }: Entry) => scope === 'local' || scope === 'worktree';
    // An agent may give Git a terminal, and then it shows what it says with a program of the config.
    if (entries.some((one) => isIts(one) && /^(?:core\.pager|pager\..+)$/.test(one.key) && !isSwitch(one.value))) return false;
    const programs = entries.filter(({ key }) => keys.test(key));
    const config: Config = { named: programs.filter((one) => isIts(one) && !(one.key === 'core.fsmonitor' && isSwitch(one.value))), own: programs.filter((one) => !isIts(one)), near: [] };
    const starts = [...config.named.flatMap((one) => namedOf(one, config)), ...hooksOf(places, config, ['post-index-change', 'reference-transaction'])];
    const may = agreed.get(places.shared);
    return starts.every(({ id }) => may?.has(id)) && !hasInner(path.join(places.own, 'index'));
  } catch {
    return false;
  }
}

/** Those Git runs in the repository one works in, as `git help hooks` lists them. */
const hooks = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase',
  'post-checkout', 'post-merge', 'pre-push', 'post-rewrite', 'pre-auto-gc', 'reference-transaction', 'post-index-change',
];
/** A larger one is told by its size and its time. */
const longestHook = 1024 * 1024;

function hooksOf({ top, shared }: Repository, { named, own }: Config, those = hooks): Named[] {
  const last = (entries: Entry[]) => entries.findLast(({ key }) => key === 'core.hookspath')?.value;
  const chosen = last(named) ?? last(own);
  const folder = chosen === undefined ? path.join(shared, 'hooks') : path.resolve(top, chosen.replace(/^~(?=\/)/, homedir()));
  // One of the person's own, somewhere else on this computer.
  if (chosen !== undefined && last(named) === undefined && path.isAbsolute(chosen.replace(/^~(?=\/)/, homedir()))) return [];
  return those.flatMap((name) => {
    const file = path.join(folder, name);
    const there = statSync(file, { throwIfNoEntry: false });
    if (!there?.isFile() || !(there.mode & 0o111)) return [];
    const text = there.size > longestHook ? `${there.size} ${there.mtimeMs}` : readFileSync(file, 'utf8');
    return [{ id: idOf(name, text), name, runs: text }];
  });
}

/** Those that run in the repository a push arrives in. */
const receiving = ['pre-receive', 'update', 'proc-receive', 'post-receive', 'post-update', 'push-to-checkout', 'reference-transaction', 'pre-auto-gc', 'post-index-change'];

const isNear = (address: string) => /^file:\/\//i.test(address) || !/^[^/]*:/.test(address);

/** As Git reads an address with a scheme; what is no sign it leaves as it is. */
const unescaped = (written: string): string => written.replace(/(?:%[0-9a-f]{2})+/gi, (signs) => Buffer.from(signs.replaceAll('%', ''), 'hex').toString());

/** All a push may go to, also by another address the config puts in the place of one. */
function nearIn(entries: Entry[]): string[] {
  const given = entries.filter(({ key }) => /^remote\..+\.(?:push)?url$/s.test(key)).map(({ value }) => value);
  const others = entries.flatMap(({ key, value }) => {
    const base = /^url\.(.*)\.(?:push)?insteadof$/s.exec(key)?.[1];
    return base === undefined ? [] : given.filter((address) => address.startsWith(value)).map((address) => base + address.slice(value.length));
  });
  return [...new Set([...given, ...others])].filter(isNear);
}

/** What starts in the repositories on this computer that these addresses lead to, once a push arrives there. Git drops there what it was told here. */
async function namedByServers(top: string, addresses: string[], may?: (id: string) => boolean): Promise<Named[]> {
  const found = await Promise.all(addresses.filter(isNear).map(async (address) => {
    const written = (/^file:\/\//i.test(address) ? unescaped(address.replace(/^file:\/\/[^/]*/i, '')) : address).replace(/^~(?=\/)/, homedir());
    const places = ['/.git', '', '.git/.git', '.git'].flatMap((end) => {
      let at: string;
      try {
        at = leadTo(top, written + end);
      } catch {
        return [];
      }
      if (statSync(at).isDirectory()) return isRepository(at) ? [{ top: at, own: at, shared: sharedOf(at), isOpen: true as const }] : [];
      return placesOf(path.dirname(at)) ?? [];
    });
    // Where we find none Git may find one all the same, and nobody would have seen what it starts.
    if (may && places.length === 0) throw new RunError('git push', 'failed', 128, `fatal: '${address}' does not appear to be a git repository\nfatal: Could not read from remote repository.`);
    return (await Promise.all(places.map(async (place) => {
      const config = await configOf(place);
      const own = config.named.filter(({ key }) => /^(?:core|filter|hook|gc)\./.test(key)).flatMap((one) => namedOf(one, config).map((its) => ({ ...its, file: path.join(place.shared, 'config') })));
      const its = hooksOf(place, config, receiving).map((one) => ({ ...one, file: path.join(place.shared, 'hooks', one.name) }));
      return [...own, ...its].filter(({ id }) => !may?.(id) && !(may && agreed.get(place.shared)?.has(id)));
    }))).flat();
  }));
  return found.flat();
}

/** Of what a push to these addresses would start on this computer: what nobody has agreed to. */
export async function unagreedAt(folder: string, addresses: string[]): Promise<Named[]> {
  const places = placesOf(folder);
  return places ? namedByServers(places.top, addresses, (id) => agreed.get(places.shared)?.has(id) ?? false) : [];
}

/** Of each index, as long as it is the same file. */
const inner = new Map<string, { stamp: string; folders: Promise<string[]> }>();

/** Repositories inside this one, as `index` has them, that are there: a look at this one runs Git in each. */
async function innerOf(top: string, index: string): Promise<string[]> {
  const stamp = stampOf(index);
  let kept = inner.get(index);
  if (kept?.stamp !== stamp) {
    kept = { stamp, folders: readInner(top, index) };
    kept.folders.catch(() => inner.delete(index));
    if (inner.size > mostConfigs) inner.clear();
    inner.set(index, kept);
  }
  return (await kept.folders).filter((folder) => existsSync(path.join(folder, '.git')));
}

/** Their mode, as it stands in the file for each. An index whose other part is another file says so with `link`. */
const mayHaveInner = (index: Buffer) => index.includes(Buffer.from([0, 0, 0xe0, 0])) || index.includes('link');
const hasInner = (index: string) => existsSync(index) && mayHaveInner(readFileSync(index));

function readInner(top: string, index: string): Promise<string[]> {
  let bytes: Buffer;
  try {
    bytes = readFileSync(index);
  } catch {
    return Promise.resolve([]);
  }
  if (!mayHaveInner(bytes)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    execFile(trueGit(), ['-c', 'core.fsmonitor=false', 'ls-files', '-s', '-z'], { cwd: top, env: { ...env, GIT_INDEX_FILE: index }, maxBuffer: 1024 * 1024 * 1024 }, (error, printed) => {
      if (error) return reject(error);
      resolve(printed.split('\0').flatMap((line) => (line.startsWith('160000 ') ? [path.join(top, line.slice(line.indexOf('\t') + 1))] : [])));
    });
  });
}

async function allIn(folder: string, index?: string, depth = 0): Promise<{ configs: Config[]; places: Repository } | null> {
  const places = placesOf(folder);
  if (!places) return null;
  const config = await configOf(places);
  // shortcut: ten repositories inside each other are looked through; one deeper keeps its programs from nobody.
  const within = depth < 10 ? await Promise.all((await innerOf(places.top, index ?? path.join(places.own, 'index'))).map((one) => allIn(one, undefined, depth + 1))) : [];
  return { configs: [config, ...within.flatMap((one) => one?.configs ?? [])], places };
}

/** `event` says when a hook of the config runs, so it belongs to its command. */
function namedOf({ key, value }: Entry, { named }: Config): Named[] {
  if (/^hook\..*\.event$/s.test(key)) return [];
  const name = key.slice(0, key.lastIndexOf('.'));
  const events = key.startsWith('hook.') ? named.filter((one) => one.key === `${name}.event`).map((one) => one.value) : [];
  return [{ id: idOf(key, value, ...events), name: key, runs: [value, ...events.map((event) => `(${event})`)].join(' ') }];
}

/** All that Git would start for this folder's repository because the repository says so. */
export async function programsIn(folder: string): Promise<Named[]> {
  const all = await allIn(folder);
  const found = all ? [...all.configs.flatMap((config) => config.named.flatMap((one) => namedOf(one, config))), ...hooksOf(all.places, all.configs[0]!), ...(await namedByServers(all.places.top, all.configs[0]!.near))] : [];
  return [...new Map(found.map((one) => [one.id, one])).values()];
}

/** The folder all worktrees of the repository around this folder share; null: there is none. */
export const repositoryAt = (folder: string): string | null => placesOf(folder)?.shared ?? null;

/** What the person agreed to, by the folder all worktrees of a repository share. The core sets it: it stands in its database. */
const agreed = new Map<string, ReadonlySet<string>>();

export function agreeGit(folder: string, ids: Iterable<string>): void {
  const repository = repositoryAt(folder);
  if (repository) agreed.set(repository, new Set(ids));
}

/**
 * For the environment of a Git that is about to run there, to be put after `given`, which is all else it gets: settings in that are taken over,
 * for Git counts them, and one count would hide the other's.
 */
export async function guardOf(folder: string, how: How, given: NodeJS.ProcessEnv = {}): Promise<Record<string, string>> {
  const all = await allIn(folder, given.GIT_INDEX_FILE);
  const may = (all && agreed.get(all.places.shared)) ?? new Set<string>();
  const put: [string, string][] = how === 'look' ? [['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null'], ['log.showSignature', 'false'], ['safe.bareRepository', 'explicit']] : [];
  for (let at = 0; at < (Number(given.GIT_CONFIG_COUNT) || 0); at++) put.push([given[`GIT_CONFIG_KEY_${at}`]!, given[`GIT_CONFIG_VALUE_${at}`] ?? '']);
  // Said outright, so that Git takes the very one whose programs we have looked at.
  const env: Record<string, string> = all?.places.isOpen ? { GIT_DIR: all.places.own } : {};
  if (!all) return asEnvironment(put);
  const own = all.configs[0]!.own;
  const ownOf = (key: string) => own.findLast((one) => one.key === key)?.value;
  const refused = new Set(all.configs.flatMap((config) => config.named.filter((one) => {
    // A look at files needs what turns them into what is committed; everything else it can do without.
    if (how === 'look' && /^(?:hook|diff)\.|^core\.(?:fsmonitor|hookspath)$/.test(one.key)) return true;
    const [its] = namedOf(one, config);
    return its !== undefined && !may.has(its.id);
  }).map(({ key }) => key)));
  for (const key of refused) {
    if (key.startsWith('hook.')) put.push([`${key.slice(0, key.lastIndexOf('.'))}.enabled`, 'false']);
    else if (key.startsWith('credential.')) continue;
    else if (key.startsWith('protocol.')) put.push(['protocol.ext.allow', 'never']);
    else if (key === 'core.gitproxy') env.GIT_PROXY_COMMAND ??= process.env.GIT_PROXY_COMMAND ?? '';
    else if (key === 'gc.recentobjectshook') put.push(['gc.auto', '0'], ['maintenance.auto', 'false']);
    else {
      put.push([key, ownOf(key) ?? harmless(key)]);
      // Without its command it could never be met.
      if (key.startsWith('filter.')) put.push([`${key.slice(0, key.lastIndexOf('.'))}.required`, 'false']);
    }
  }
  if ([...refused].some((key) => key.startsWith('credential.'))) {
    // The empty one drops all before it; then come the person's own, in their order.
    put.push(['credential.helper', ''], ...own.filter(({ key }) => key.startsWith('credential.')).map(({ key, value }): [string, string] => [key, value]));
  }
  if (how === 'act' && !refused.has('core.hookspath')) {
    if (hooksOf(all.places, all.configs[0]!).some(({ id }) => !may.has(id))) put.push(['core.hooksPath', '/dev/null']);
    // Said outright, so that Git takes the very ones we have looked at.
    else if (ownOf('core.hookspath') === undefined && !all.configs[0]!.named.some(({ key }) => key === 'core.hookspath')) put.push(['core.hooksPath', path.join(all.places.shared, 'hooks')]);
  }
  // A path of the person's own that counts from the repository leads to what the repository brings.
  const ownHooks = ownOf('core.hookspath');
  if (refused.has('core.hookspath') && ownHooks !== undefined && !/^[~/]/.test(ownHooks)) put.push(['core.hooksPath', '/dev/null']);
  return { ...env, ...asEnvironment(put) };
}

/** The way to tell Git more than its files do, whatever signs are in it. The repositories inside this one hear it too. */
function asEnvironment(put: [string, string][]): Record<string, string> {
  if (put.length === 0) return {};
  const before = Number(process.env.GIT_CONFIG_COUNT) || 0;
  return Object.fromEntries([
    // What this process was started with goes on, also for a caller that leaves Git's variables out.
    ...Object.entries(process.env).filter((entry): entry is [string, string] => /^GIT_CONFIG_(?:KEY|VALUE)_/.test(entry[0])),
    ['GIT_CONFIG_COUNT', String(before + put.length)],
    ...put.flatMap(([key, value], at) => [[`GIT_CONFIG_KEY_${before + at}`, key], [`GIT_CONFIG_VALUE_${before + at}`, value]]),
  ]);
}
