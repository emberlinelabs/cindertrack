import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Closed, Fence, Permission, StartInput } from '../protocol/commands.ts';
import type { Abilities } from './contract.ts';
import { realPlace } from './guarded.ts';
import type { Side } from './places.ts';

/**
 * A fence that the operating system holds, around a program and all it starts: it writes only in its own folders and reads no keys. It does not hold the
 * network. macOS: `sandbox-exec`, which Apple calls old and everybody uses. Linux: `bwrap`, which the person installs.
 */

const mac = '/usr/bin/sandbox-exec';
let here: 'mac' | 'linux' | null | undefined;

/** What a fence can be made with on this computer. Looked up once. */
export function fenceHere(): 'mac' | 'linux' | null {
  if (here !== undefined) return here;
  if (process.platform === 'darwin') return (here = existsSync(mac) ? 'mac' : null);
  if (process.platform === 'linux') return (here = spawnSync('bwrap', ['--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', 'true'], { stdio: 'ignore', timeout: 5_000 }).status === 0 ? 'linux' : null);
  return (here = null);
}

/** With `fenced` where it can be had. An agent's own fence needs the same of the system as ours. */
export const withFence = (permissions: readonly Permission[], fence: Abilities['fence']): readonly Permission[] => (fence && fenceHere() ? [...permissions, 'fenced'] : permissions);

const refuse = (text = 'No fence could be put around the agent, so it was not started.'): never => { throw Object.assign(new Error(text), { code: 'no-fence' }); };

function checked(place: string): string {
  // eslint-disable-next-line no-control-regex
  if (!path.isAbsolute(place) || /[\0-\x1f\x7f]/.test(place)) refuse();
  return place;
}
/** A rule for a link holds nothing: the system asks for the place it leads to. */
const real = (place: string): string => realPlace(checked(place)) ?? refuse();
export const isWithin = (folder: string, place: string) => place === folder || place.startsWith(folder === '/' ? '/' : folder + path.sep);
/** Whether the words behind one `cd` after another lead to a place in this folder, links followed. One that hides where it goes, such as `~`, `-` or a variable, leads out. */
export function staysIn(folder: string, ...words: string[]): boolean {
  if (words.some((word) => /^$|^[~-]|[$`*?[{"'\\]|(?:^|\/)\.\.(?:\/|$)/.test(word))) return false;
  const place = realPlace(path.resolve(folder, ...words));
  return place !== null && isWithin(realPlace(folder) ?? folder, place);
}

/** Every folder and link one comes by on the way to a place, and where it ends. */
function wayTo(place: string): { by: string[]; end: string } {
  const by: string[] = [];
  let at = path.parse(checked(place)).root;
  for (const part of place.split(path.sep).filter(Boolean)) {
    const next = path.join(at, part);
    by.push(next);
    at = lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink() ? (existsSync(next) ? realpathSync.native(next) : refuse()) : next;
    if (at !== next) by.push(...wayTo(at).by);
  }
  return { by, end: at };
}

/** All of it real, and what follows from it. */
function drawn({ write, closed, hidden, shown }: Fence) {
  const ways = closed.map(wayTo);
  const roots = [...new Set(write.map(real))];
  const keys = [...new Set(hidden.map(real))];
  const ends = [...new Set(ways.map(({ end }) => end))];
  const isHidden = (place: string) => keys.some((key) => isWithin(key, place));
  return {
    roots, keys, ends,
    /** What holds something closed may not be moved away, nor another be put in its place. */
    holders: [...new Set(ways.flatMap(({ by }) => by))].filter((one) => !ends.includes(one) && roots.some((root) => isWithin(root, one))),
    workInKeys: roots.filter(isHidden),
    seenInKeys: [...new Set([...shown.map(real), ...roots])].filter(isHidden),
  };
}

function above(place: string): string[] {
  const up = path.dirname(place);
  return up === place ? [] : [...above(up), up];
}

/** The rules for `sandbox-exec`. The last one that fits counts. */
export function profileFor(fence: Fence): string {
  const { roots, keys, ends, holders, workInKeys, seenInKeys } = drawn(fence);
  const text = (place: string) => `"${place.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  const rule = (what: string, kind: 'subpath' | 'literal', places: string[]) => (places.length ? `(${what} ${places.map((place) => `(${kind} ${text(place)})`).join(' ')})\n` : '');
  return `(version 1)
(allow default)
; Others that would do it in its place: programs that run already, the services of the system, and whatever listens on a socket, such as Docker.
(deny appleevent-send lsopen job-creation user-preference-write)
(deny mach-lookup (global-name "com.apple.coreservices.appleevents"))
(deny signal)
(allow signal (target same-sandbox))
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
${rule('allow network-outbound', 'subpath', roots)}(deny file-write*)
(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/ptmx") (regex #"^/dev/tty") (regex #"^/dev/fd/"))
${rule('allow file-write*', 'subpath', roots)}${rule('deny file-write*', 'subpath', keys)}${rule('allow file-write*', 'subpath', workInKeys)}${rule('deny file-write*', 'subpath', ends)}${rule('deny file-write-unlink file-write-create', 'literal', holders)}${rule('deny file-read*', 'subpath', keys)}${rule('allow file-read-metadata', 'literal', [...new Set(seenInKeys.flatMap(above))].filter((one) => keys.some((key) => isWithin(key, one))))}${rule('allow file-read*', 'subpath', seenInKeys)}`;
}

/**
 * What `bwrap` lays over a place that is not there it makes there, empty, and leaves: `$1` is a folder of ours outside every fence, `$2` how many such places
 * follow, a folder that has to be there before it with a `/`. They are noted while the lock is shared, and go once nobody else is behind a fence: taken away earlier, the place would be open for the others.
 * Without `flock` nothing is taken away. The lock is not handed on, or what is in the fence could let go of it.
 */
const thenClean = `
lock=$1; n=$2; shift 2
hold() { case $1 in */) mkdir -p -m 700 "$1";; esac; }
if command -v flock >/dev/null && exec 9>>"$lock/lock"; then
  flock -s 9
  while [ "$n" -gt 0 ]; do { [ -e "$1" ] || [ -L "$1" ]; } || printf '%s\\n' "\${1%/}" >>"$lock/made"; hold "$1"; shift; n=$((n - 1)); done
  bwrap "$@" 9>&-; code=$?
  if flock -xn 9 && [ -f "$lock/made" ]; then
    sort -ru "$lock/made" | while IFS= read -r one; do
      if [ -L "$one" ]; then :; elif [ -d "$one" ]; then rmdir "$one" 2>/dev/null; elif [ -f "$one" ] && [ ! -s "$one" ]; then rm -f "$one"; fi
    done
    rm -f "$lock/made"
  fi
  exit $code
fi
while [ "$n" -gt 0 ]; do hold "$1"; shift; n=$((n - 1)); done
exec bwrap "$@"`;

/** Each mount lies over those before it. `made`: what is not there yet and will be, the outer ones first. */
function wordsForBwrap(fence: Fence): { words: string[]; made: string[] } {
  const { roots, keys, ends: all, holders, seenInKeys } = drawn(fence);
  // Outside of what is open nothing can be written anyway, nor made to lie something over it; and what lies in something closed is closed with it.
  // Nothing can be mounted on a link, so whoever is in the fence could put a folder of their own in its place.
  const link = holders.find((one) => lstatSync(one, { throwIfNoEntry: false })?.isSymbolicLink() && !all.some((end) => isWithin(end, one)));
  if (link) refuse(`No fence can be put around this folder on Linux: ${link} is a link and leads to what has to stay closed. Put the folder itself in its place, or choose another permission. The agent was not started.`);
  const ends = all.filter((one) => roots.some((root) => isWithin(root, one)) && !all.some((other) => other !== one && isWithin(other, one)));
  // One that is empty may be of another fence, and go before this one stands.
  const isEmpty = (place: string) => { const its = statSync(place, { throwIfNoEntry: false }); return !its || (its.isDirectory() ? readdirSync(place).length === 0 : its.size === 0); };
  const isFile = (place: string) => statSync(place, { throwIfNoEntry: false })?.isFile() ?? path.basename(place).includes('.', 1);
  const upTo = (place: string) => above(place).filter((one) => roots.some((root) => root !== one && isWithin(root, one)));
  const pinned = [...new Set([...holders, ...ends.flatMap(upTo)])].filter((one) => !ends.some((end) => isWithin(end, one))).sort();
  const isFolder = (place: string) => statSync(place).isDirectory();
  const over = (place: string) => (isFolder(place) ? ['--tmpfs', place] : ['--ro-bind', '/dev/null', place]);
  const sockets = [`/run/user/${process.getuid?.()}`, '/run/docker.sock', '/run/podman'].filter((one) => existsSync(one));
  const words = [
    '--die-with-parent', '--unshare-pid', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    ...sockets.flatMap(over),
    ...roots.flatMap((one) => ['--bind', one, one]),
    ...keys.filter((one) => existsSync(one)).flatMap(over),
    ...seenInKeys.filter((one) => existsSync(one)).flatMap((one) => [roots.includes(one) ? '--bind' : '--ro-bind', one, one]),
    // Where something is mounted nothing can be moved away, but what only holds it could be: so that is made too, if need be, and mounted.
    ...pinned.filter((one) => !roots.includes(one) && (!existsSync(one) || isFolder(one))).flatMap((one) => ['--bind', one, one]),
    // What is not there yet gets an empty one, or the agent would make it.
    ...ends.flatMap((one) => (!isEmpty(one) ? ['--ro-bind', one, one] : isFile(one) ? ['--ro-bind', '/dev/null', one] : ['--tmpfs', one, '--remount-ro', one])),
  ];
  return { words, made: [...pinned.filter((one) => !existsSync(one) || (isFolder(one) && isEmpty(one) && !roots.includes(one))).map((one) => `${one}/`), ...ends.filter(isEmpty)] };
}

/** How a program is started behind it. Throws `no-fence` where that cannot be: never without. */
export function behind(fence: Fence, program: string, words: readonly string[]): { program: string; words: string[] } {
  const kind = fenceHere();
  if (kind === 'mac') return { program: mac, words: ['-p', profileFor(fence), program, ...words] };
  if (kind === 'linux') {
    const { words: mounts, made } = wordsForBwrap(fence);
    // Beside the caches of all projects, of which only its own is open to it.
    return { program: '/bin/sh', words: ['-c', thenClean, 'fence', path.dirname(path.dirname(fence.cache)), String(made.length), ...made, ...mounts, '--', program, ...words] };
  }
  return process.platform === 'linux' ? refuse('A fence needs bubblewrap (bwrap), which is not installed or may not run here. The agent was not started.') : refuse();
}

/** What an agent keeps of its own at home: where it has to write, and what of that starts something later or tells it what to do, there or not. */
export interface OwnData { write: string[]; closed: string[] }

/** All files by which a person tells an agent something in all projects. */
export const personsFiles = ({ instructions, newInstructions, notes = [], skills, helpers, servers, starts = {} }: Side): string[] => [
  ...instructions.flat(), ...(newInstructions ? [newInstructions] : []), ...notes.map(({ folder }) => folder), ...skills, ...(helpers ? [helpers.folder] : []),
  ...servers.map(({ file }) => file), ...(starts.settings ?? []).map(({ file }) => file), ...(starts.code ?? []),
];

/** The fence of a chat with what its agent needs. Throws where the chat should have one and has none. */
export function fenceWith({ fence, scratch }: Pick<StartInput, 'fence' | 'scratch'>, own: OwnData): Fence {
  if (!fence) return refuse();
  // The agent would make them, and a rule for a place under a folder that is not there may not hold on every system.
  for (const folder of own.write) mkdirSync(folder, { recursive: true, mode: 0o700 });
  return { ...fence, write: [...fence.write, ...own.write], closed: [...fence.closed, ...own.closed], shown: [...fence.shown, ...(scratch ? [scratch] : [])] };
}

/** For an agent whose maker's fence holds only its commands: whether one of its own tools may write there. */
export function mayWrite(fence: Fence, place: string): boolean {
  const at = realPlace(place);
  const lies = (folders: readonly string[]) => folders.some((folder) => isWithin(realPlace(folder) ?? folder, at!));
  return at !== null && lies(fence.write) && !lies(fence.closed);
}
/** What it may not read, as `closed.ts` asks about it. */
export const keysOf = ({ hidden }: Fence, closed: readonly Closed[] = []): Closed[] => hidden.filter((one) => !closed.some(({ folder }) => folder === one)).map((folder) => ({ folder, open: [], secrets: ['**'] }));

/** Leads caches and temporary files into the fence. A shared one would be a way out: what one project puts there another one runs. */
const ownCaches = (folder: string): Record<string, string> => ({
  TMPDIR: path.join(folder, 'tmp'), XDG_CACHE_HOME: path.join(folder, 'xdg'), npm_config_cache: path.join(folder, 'npm'), PIP_CACHE_DIR: path.join(folder, 'pip'),
  GOCACHE: path.join(folder, 'go-build'), GOMODCACHE: path.join(folder, 'go-mod'), CARGO_HOME: path.join(folder, 'cargo'),
});

/**
 * On a Mac `/usr/bin/git` and its like only look up the true program, note in a place all programs share where it was, and complain with each call when they
 * may not. What stands there other programs believe, so it stays closed, and the true ones come first.
 */
export function truePrograms(): string | null {
  if (process.platform !== 'darwin') return null;
  const chosen = '/var/db/xcode_select_link';
  const folders = [...(existsSync(chosen) ? [realpathSync(chosen)] : []), '/Applications/Xcode.app/Contents/Developer', '/Library/Developer/CommandLineTools'];
  return folders.map((folder) => path.join(folder, 'usr/bin')).find((folder) => existsSync(path.join(folder, 'git'))) ?? null;
}

/** What a program behind it is started with. */
export function inFence({ cache }: Fence, environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const programs = truePrograms();
  const PATH = (environment.PATH ?? '').split(path.delimiter).flatMap((folder) => (folder === '/usr/bin' && programs ? [programs, folder] : [folder])).join(path.delimiter);
  return { ...environment, ...ownCaches(cache), ...(environment.PATH !== undefined && { PATH }) };
}
