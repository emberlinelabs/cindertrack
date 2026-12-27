import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { Trouble, type Master } from './ssh.ts';

/** What is run on the other machine: plain `sh`, as the person who signed in, never as root. No single quote may stand in it (`ssh.ts`). */

/** Our app as one file, to be sent, as `npm pack` makes it: all of it in one folder, with `cindertrack.mjs` in there. */
export interface Pack {
  version: string;
  file(): Promise<string>;
}

/** `path`: the command the person installed there. `own`: what we have put there. */
type Program = 'path' | 'own';
/** In words that every shell reads alike, for `startThere` hands them to the person's own. */
const programs: Record<Program, string> = { path: 'cindertrack', own: 'node ~/.cindertrack/app/current/cindertrack.mjs' };

// Of these answers nothing is used here but a port of theirs and two versions to show.
const StatusSchema = z.object({ running: z.boolean(), address: z.string().optional(), version: z.string().max(100).optional() });
const CodeSchema = z.object({ code: z.string().max(100) });
export interface There {
  /** Null: none is found. */
  node: string | null;
  program: Program | null;
  version: string | null;
  /** Of the core that runs there. */
  port: number | null;
}

/** The search path of the login shell; where that has no Node, the one of a shell somebody types in, for there nvm and its like are set up. */
const setUp = `
cd "$HOME" || exit 1
fits() { command -v node >/dev/null 2>&1 && node -e "process.exit(Number(process.versions.node.split(\\".\\")[0]) >= 24 ? 0 : 1)"; }
for how in -lc -ic; do
  found=$("\${SHELL:-/bin/sh}" $how env 2>/dev/null </dev/null | sed -n "s/^PATH=//p" | tail -n 1)
  [ -n "$found" ] && PATH=$found && export PATH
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
  const ask = (name: Program) => `printf "ct-${name} %s\\n" "$(${programs[name]} status --json 2>/dev/null </dev/null | tail -n 1)"`;
  const out = await master.run(`${setUp}
printf "ct-node %s\\n" "$(node -p process.versions.node 2>/dev/null)"
fits || exit 0
command -v cindertrack >/dev/null 2>&1 && ${ask('path')}
[ -e "$HOME/.cindertrack/app/current/cindertrack.mjs" ] && ${ask('own')}
exit 0`);
  const node = lineAfter(out, 'node');
  const there: There = { node: /^[\w.+-]{1,40}$/.test(node) ? node : null, program: null, version: null, port: null };
  // What we have put there comes last and wins: it is there because the other one would not do.
  for (const name of ['path', 'own'] as const) {
    const status = read(StatusSchema, lineAfter(out, name));
    if (!status) continue;
    there.program = name;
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

/** Everything lands in a folder of its own that takes its place in one step at the end: half of it is never run. */
export async function putThere(master: Master, pack: Pack): Promise<void> {
  const { version } = pack;
  if (!/^[\w.+-]{1,60}$/.test(version)) throw new Error(`A strange version: ${version}`);
  const file = await pack.file();
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  const sum = hash.digest('hex');
  const out = await master.run(`${setUp}
umask 077
mkdir -p .cindertrack/app && cd .cindertrack/app || exit 1
new=.new-$$
trap "rm -rf $new $new.tgz" EXIT
cat >$new.tgz || exit 1
sum=$( (sha256sum $new.tgz 2>/dev/null || shasum -a 256 $new.tgz) | cut -c 1-64)
[ "$sum" = ${sum} ] || { echo "What arrived is not what was sent." >&2; exit 1; }
name=${version}
[ -e $name ] && [ "$(cat $name/.sum 2>/dev/null)" != $sum ] && name=${version}-${sum.slice(0, 8)}
if [ ! -e $name ]; then
  mkdir $new && tar -xzf $new.tgz --strip-components 1 -C $new && [ -f $new/cindertrack.mjs ] || { echo "It could not be unpacked." >&2; exit 1; }
  # Beside it stand what the terminal and the browser need. Without them, or without a network, all the rest works.
  [ -f $new/package.json ] && command -v npm >/dev/null 2>&1 && (cd $new && npm install --omit=dev --no-package-lock --no-audit --no-fund </dev/null >/dev/null 2>&1)
  echo $sum >$new/.sum && mv $new $name || exit 1
fi
ln -s $name $new-link && { mv -fT $new-link current 2>/dev/null || mv -fh $new-link current; } && echo "ct-put yes"`, { input: createReadStream(file), within: 30 * 60_000 });
  if (!lineAfter(out, 'put')) throw new Trouble('failed', 'What was sent could not be put in its place.');
}
