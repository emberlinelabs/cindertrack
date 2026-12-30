import { createHash } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { runsUs, type Build, type System } from './node.ts';
import { Trouble, type Master } from './ssh.ts';

/** What is run on the other machine: plain `sh`, as the person who signed in, never as root. No single quote may stand in it (`ssh.ts`). */

/** Our app as one file, to be sent, as `npm pack` makes it: all of it in one folder, with `cindertrack.mjs` in there. */
export interface Pack {
  version: string;
  file(): Promise<string>;
}

/** `path`: the command the person installed there. `own`: what we have put there, by a Node of the person. `own-node`: the same, by the Node we have brought. */
export type Program = 'path' | 'own' | 'own-node';
/** Nobody but our app is led to it: no search path names it, so agents and terminals there find the Node of the person, or none, as they do without us. */
const ownNode = '~/.cindertrack/node/current/bin';
const app = '~/.cindertrack/app/current/cindertrack.mjs';
/** In words that every shell reads alike, for `startThere` hands them to the person's own. */
const programs: Record<Program, string> = { path: 'cindertrack', own: `node ${app}`, 'own-node': `${ownNode}/node ${app}` };

// Of these answers nothing is used here but a port of theirs and two versions to show.
const StatusSchema = z.object({ running: z.boolean(), address: z.string().optional(), version: z.string().max(100).optional() });
const CodeSchema = z.object({ code: z.string().max(100) });
export interface There {
  /** The person's own, also one that is too old for us. Null: none is found. */
  node: string | null;
  /** The one we have brought. Null: there is none, or it does not run. */
  ownNode: string | null;
  system: System;
  /** Bytes the person may still write in their home folder there. Null: it does not say. */
  free: number | null;
  program: Program | null;
  version: string | null;
  /** Of the core that runs there. */
  port: number | null;
}

/** The search path of the login shell; where that has no Node, the one of a shell somebody types in, for there nvm and its like are set up. */
export const setUp = `
cd "$HOME" || exit 1
fits() { command -v node >/dev/null 2>&1 && node -e "process.exit(Number(process.versions.node.split(\\".\\")[0]) >= 24 ? 0 : 1)"; }
for how in -lc -ic; do
  found=$("\${SHELL:-/bin/sh}" $how env 2>/dev/null </dev/null | sed -n "s/^PATH=//p" | tail -n 1)
  [ -n "$found" ] && PATH=$found && export PATH
  # In a Linux of a Windows also the programs of that Windows are found, and ours would take its agents for some of this Linux.
  [ -n "$WSL_DISTRO_NAME" ] && PATH=$(printf "%s" "$PATH" | tr ":" "\\n" | grep -v "^/mnt/[a-z]/" | paste -s -d ":" -) && export PATH
  fits && break
done
`;
const lineAfter = (out: string, name: string) => out.match(new RegExp(`^ct-${name} (.*)$`, 'm'))?.[1]?.trim() ?? '';
const read = <T extends z.ZodType>(schema: T, text: string): z.infer<T> | null => {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

export async function lookThere(master: Master): Promise<There> {
  const ask = (name: string, program: Program) => `printf "ct-${name} %s\\n" "$(${programs[program]} status --json 2>/dev/null </dev/null | tail -n 1)"`;
  const out = await master.run(`${setUp}
printf "ct-node %s\\n" "$(node -p process.versions.node 2>/dev/null)"
printf "ct-own-node %s\\n" "$(${ownNode}/node -p process.versions.node 2>/dev/null)"
printf "ct-system %s|%s|%s|%s|%s|%s\\n" "$(uname -s)" "$(uname -m)" "$(getconf LONG_BIT 2>/dev/null)" "$(getconf GNU_LIBC_VERSION 2>/dev/null || ldd --version 2>&1 | head -n 1)" "$(sw_vers -productVersion 2>/dev/null)" "$(ls /usr/lib/libstdc++.so.6 2>/dev/null)"
printf "ct-free %s\\n" "$(df -Pk . 2>/dev/null | awk "NR == 2 { print \\$4 }")"
has() { [ -e .cindertrack/app/current/cindertrack.mjs ]; }
if fits; then
  command -v cindertrack >/dev/null 2>&1 && ${ask('path', 'path')}
  has && ${ask('own', 'own')}
else
  has && ${ask('own', 'own-node')}
fi
exit 0`);
  const version = (name: string) => /^[\w.+-]{1,40}$/.exec(lineAfter(out, name))?.[0] ?? null;
  const [os = '', processor = '', bits = '', libc = '', release = '', cpp = ''] = lineAfter(out, 'system').split('|').map((word) => word.trim().slice(0, 100));
  const free = lineAfter(out, 'free');
  const there: There = {
    node: version('node'), ownNode: version('own-node'), system: { os, processor, bits: Number(bits) || 64, libc, hasCpp: cpp !== '', release }, free: /^\d+$/.test(free) ? Number(free) * 1024 : null,
    program: null, version: null, port: null,
  };
  // What we have put there comes last and wins: it is there because the other one would not do.
  for (const name of ['path', 'own'] as const) {
    const status = read(StatusSchema, lineAfter(out, name));
    if (!status) continue;
    there.program = name === 'own' && !runsUs(there.node) ? 'own-node' : name;
    // Both speak of the one core of that account.
    there.version = status.version ?? there.version;
    there.port = status.running ? portOf(status.address) : null;
  }
  return there;
}

/** Only the port: the tunnel leads to the machine's own 127.0.0.1, whatever address it names. */
function portOf(address = ''): number | null {
  const port = Number(URL.parse(address)?.port);
  return port > 0 ? port : null;
}

/**
 * Comes back when it answers. It goes on without us: `start` stays in front of its window, and there is none here. The person's shell starts it, so
 * that its agents have all that is set there, not the search path alone.
 */
export async function startThere(master: Master, program: Program): Promise<void> {
  const out = await master.run(`${setUp}
(umask 077; mkdir -p .cindertrack)
(nohup "\${SHELL:-/bin/sh}" $how "${programs[program]} start" </dev/null >.cindertrack/start.log 2>&1 &)
for try in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  ${programs[program]} status --json </dev/null 2>/dev/null | grep -q "\\"running\\":true" && echo "ct-runs yes" && exit 0
  sleep 1
done
printf "ct-said %s\\n" "$(tail -n 1 .cindertrack/start.log)"`, { within: 90_000 });
  if (!lineAfter(out, 'runs')) throw new Trouble('failed', lineAfter(out, 'said') || 'CinderTrack did not start there.');
}

export async function stopThere(master: Master, program: Program): Promise<void> {
  await master.run(`${setUp}
${programs[program]} stop </dev/null >/dev/null 2>&1
exit 0`, { within: 90_000 });
}

/** A code that lets this computer in, made by the machine's own command. */
export async function codeFrom(master: Master, program: Program): Promise<string> {
  const out = await master.run(`${setUp}
printf "ct-code %s\\n" "$(${programs[program]} pair --json </dev/null 2>/dev/null | tail -n 1)"`);
  const answer = read(CodeSchema, lineAfter(out, 'code'));
  if (!answer) throw new Trouble('failed', 'CinderTrack there gave no code to come in with.');
  return answer.code;
}

/** How much of what is sent is on its way. */
export type Told = (done: number) => void;
function counted(file: string, told: Told): ReadStream {
  const input = createReadStream(file);
  let done = 0;
  // Heard beside the pipe to ssh, which holds both back.
  input.on('data', (piece) => told((done += piece.length)));
  return input;
}

/**
 * Takes what is sent into a folder of its own, looks whether it is that, and unpacks it. Everything takes its place in one step at the end: half of
 * it is never run. `$new` goes in any case, also when the line does.
 */
const receive = (folder: string, sum: string) => `umask 077
mkdir -p .cindertrack/${folder} && cd .cindertrack/${folder} || exit 1
new=.new-$$
trap "rm -rf $new $new.tgz" EXIT
fail() { printf "%s\\n" "$1" | head -n 1 >&2; exit 1; }
cat >$new.tgz || exit 1
sum=$( (sha256sum $new.tgz 2>/dev/null || shasum -a 256 $new.tgz) | cut -c 1-64)
[ "$sum" = ${sum} ] || fail "What arrived is not what was sent."
unpack() { why=$(mkdir $new && tar -xzf $new.tgz --strip-components 1 -C $new "$@" 2>&1) || fail "It could not be unpacked. $why"; }`;
const leadTo = `ln -s $name $new-link && { mv -fT $new-link current 2>/dev/null || mv -fh $new-link current; }`;
const sendWithin = 30 * 60_000;

/** The Node its makers built, beside our app. It has to run there before it takes its place, and one that nothing runs on any more goes. */
export async function putNode(master: Master, { version, file: name, sum }: Pick<Build, 'version' | 'file' | 'sum'>, file: string, told: Told = () => {}): Promise<void> {
  const inside = path.basename(name, '.tar.gz');
  if (!/^v\d+\.\d+\.\d+$/.test(version) || !/^[\w.-]{1,80}$/.test(inside)) throw new Error(`A strange Node: ${version} ${name}`);
  const out = await master.run(`${setUp}
${receive('node', sum)}
name=${version}
says() { "$1/bin/node" -p process.versions.node 2>&1; }
if [ "$(says $name)" != ${version.slice(1)} ]; then
  unpack ${['bin', 'lib', 'LICENSE'].map((part) => `${inside}/${part}`).join(' ')}
  why=$(says $new)
  [ "$why" = ${version.slice(1)} ] || fail "Node does not run there. $why"
  rm -rf $name && mv $new $name || exit 1
fi
${leadTo} || exit 1
# Runners and terminals of an earlier start go on with the one they began with. Where nobody can tell what runs, all stay.
used=$(ps -axww -o command= 2>/dev/null)
[ -n "$used" ] && for old in v*; do
  case "$used" in *"/.cindertrack/node/$old/bin/"*) ;; *) [ "$old" = "$name" ] || rm -rf "$old" ;; esac
done
echo "ct-put yes"`, { input: counted(file, told), within: sendWithin });
  if (!lineAfter(out, 'put')) throw new Trouble('failed', 'What was sent could not be put in its place.');
}

/** `byOwnNode`: no Node of the person fits, so what it needs besides is fetched with the one we have brought. */
export async function putThere(master: Master, pack: Pack, { byOwnNode = false, told = () => {} }: { byOwnNode?: boolean; told?: Told } = {}): Promise<void> {
  const { version } = pack;
  if (!/^[\w.+-]{1,60}$/.test(version)) throw new Error(`A strange version: ${version}`);
  const file = await pack.file();
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  const sum = hash.digest('hex');
  const out = await master.run(`${setUp}
${receive('app', sum)}
name=${version}
[ -e $name ] && [ "$(cat $name/.sum 2>/dev/null)" != $sum ] && name=${version}-${sum.slice(0, 8)}
if [ ! -e $name ]; then
  unpack
  [ -f $new/cindertrack.mjs ] || fail "It could not be unpacked. No CinderTrack is in it."
  # Beside it stand what the terminal and the browser need. Without them, or without a network, all the rest works.
  (${byOwnNode ? `PATH=${ownNode}:$PATH && ` : ''}cd $new && [ -f package.json ] && command -v npm >/dev/null 2>&1 && npm install --omit=dev --no-package-lock --no-audit --no-fund --fetch-retries=1 --fetch-timeout=120000 </dev/null >/dev/null 2>&1)
  echo $sum >$new/.sum && mv $new $name || exit 1
fi
${leadTo} && echo "ct-put yes"`, { input: counted(file, told), within: sendWithin });
  if (!lineAfter(out, 'put')) throw new Trouble('failed', 'What was sent could not be put in its place.');
}
