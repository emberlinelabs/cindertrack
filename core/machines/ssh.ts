import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { PassThrough, type Readable, type Writable } from 'node:stream';
import type { MachineState } from '../../protocol/machines.ts';
import { newId } from '../../protocol/ids.ts';
import type { Tunnel } from './callbacks.ts';
import type { Target } from './hosts.ts';
import { distrosIn, inDistro, listing, terminalIn, textOf, wordsIn } from './wsl.ts';

/** Why a machine cannot be reached, as the state it is in from now on. */
export class Trouble extends Error {
  state: MachineState;
  constructor(state: MachineState, words: string) {
    super(words);
    this.state = state;
  }
}

/** It let us in, and there is no shell that understands us: a Windows, or an account that may run nothing. */
export class NoShell extends Trouble {
  constructor(words: string) {
    super('failed', words);
  }
}

/** A key a machine showed. `line` is what goes into a file of known hosts. */
export interface HostKey {
  line: string;
  fingerprint: string;
}

/** One connection that stands: what is run over there and the tunnel go through it, so that a hardware key is touched once. */
export interface Master {
  /** Runs `script` in a shell there. Rejects with `Trouble` when the connection ends before it does. */
  run(script: string, more?: { input?: Readable; within?: number }): Promise<string>;
  /** Begins `script` there, to be heard while it runs. */
  start(script: string): Running;
  /** A socket of ours that leads to this port of the machine's own `127.0.0.1`, for as long as the connection stands. */
  forward(port: number): Promise<string>;
  /** The same for a while, and to whatever listens there by the name `localhost`. */
  tunnel(port: number): Promise<Tunnel>;
  /** Settles with the last words of ssh when the connection has ended, for whatever reason. */
  ended: Promise<string>;
  end(): void;
}

/** What runs over there and is heard meanwhile. */
export interface Running {
  in: Writable;
  out: Readable;
  said: Readable;
  /** Its code, null once it was let go of. Rejects with `Trouble` when the connection ends before it does. */
  over: Promise<number | null>;
  /** Nobody hears it any more. All it notices is that its input has ended. */
  drop(): void;
}

/** A person may have to touch a hardware key. */
const openWithin = 60_000;
const mostSaid = 1024 * 1024;

const settled = {
  // Nobody sees a prompt: ssh fails in its place, and the person hears what it said.
  BatchMode: 'yes',
  LogLevel: 'ERROR',
  ConnectTimeout: '15',
  ServerAliveInterval: '15',
  ServerAliveCountMax: '3',
  UpdateHostKeys: 'no',
  // What the person's config may say for this host, and what would stand in our way here.
  RemoteCommand: 'none',
  PermitLocalCommand: 'no',
  ClearAllForwardings: 'yes',
  ControlPersist: 'no',
};
const options = (all: Record<string, string>) => Object.entries(all).flatMap(([name, value]) => ['-o', `${name}=${value}`]);
const lastLine = (said: string) => said.trim().split('\n').at(-1)?.trim() ?? '';
/** How a script becomes a command line over there: one word in single quotes, which every login shell takes as it is. */
export function lineFor(script: string): string {
  if (script.includes("'")) throw new Error('A script for another machine holds a single quote');
  return `sh -c '${script}'`;
}
const quoted = (file: string) => `"${file}"`;

export type Ssh = ReturnType<typeof createSsh>;

/** The person's own `ssh`, with their config, agent and keys. `folder` is ours, for the sockets. `config` stands in for `~/.ssh/config`. */
export function createSsh({ config, folder, program = 'ssh' }: { config: string | null; folder: string; program?: string }) {
  // What a core that was killed has left. Its connections end by themselves (see `open`).
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const own = config === null ? [] : ['-F', config];
  const to = ({ host, user, port }: Target) => [...(user === null ? [] : ['-l', user]), ...(port === null ? [] : ['-p', String(port)]), '--', host];

  function start(args: string[], stdin: 'ignore' | 'pipe'): ChildProcess {
    // Without a terminal: a jump host's ssh does not know of `BatchMode` and would ask for a password in the window the core was started in.
    return spawn(program, args, { detached: true, stdio: [stdin, 'pipe', 'pipe'], env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never' } });
  }

  /** Our ends go too: over a connection that stands, the connection itself keeps the others open until that program has ended over there, which may be never. */
  function letGo(child: ChildProcess): void {
    child.kill('SIGKILL');
    for (const stream of child.stdio) stream?.destroy();
  }

  /** `printed`: all of it, as it came. */
  function hear(child: ChildProcess, input?: Readable, { into = child.stdin, from = child.stdout }: { into?: Writable | null; from?: Readable | null } = {}): Promise<{ code: number | null; out: string; said: string; printed: Buffer }> {
    return new Promise((resolve, reject) => {
      const pieces = { out: [] as Buffer[], said: [] as Buffer[] };
      let bytes = 0;
      const keep = (name: 'out' | 'said') => (piece: Buffer) => {
        bytes += piece.length;
        if (bytes > mostSaid) return letGo(child);
        pieces[name].push(piece);
      };
      from!.on('data', keep('out'));
      child.stderr!.on('data', keep('said'));
      child.on('error', (error: NodeJS.ErrnoException) => reject(new Trouble('failed', error.code === 'ENOENT' ? 'There is no program ssh on this computer.' : error.message)));
      child.on('close', (code) => {
        const [out, said] = [Buffer.concat(pieces.out), Buffer.concat(pieces.said)];
        resolve({ code, out: out.toString('utf8'), said: textOf(said), printed: Buffer.concat([out, said]) });
      });
      // It may end before it has read everything; its code says why.
      into?.on('error', () => {});
      if (!input) return void into?.end();
      input.on('error', () => letGo(child));
      input.pipe(into!);
    });
  }

  /** What ssh makes of this name: address, port, person, and the person's files of known hosts. */
  async function resolve(target: Target): Promise<{ place: string; known: string[] }> {
    const { code, out, said } = await hear(start([...own, '-G', ...to(target)], 'ignore'));
    if (code !== 0) throw new Trouble('failed', lastLine(said) || 'ssh does not understand this name.');
    const facts = new Map(out.split('\n').map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]));
    return { place: ['user', 'hostname', 'port'].map((name) => facts.get(name)).join(' '), known: facts.get('userknownhostsfile')?.split(' ') ?? [] };
  }

  /** The key a machine shows, asked for without signing in there. */
  async function keyOf(target: Target): Promise<HostKey> {
    const file = path.join(folder, `${newId()}.key`);
    const asking = { ...settled, StrictHostKeyChecking: 'accept-new', UserKnownHostsFile: quoted(file), HashKnownHosts: 'no', PreferredAuthentications: 'none', PubkeyAuthentication: 'no' };
    // `-S none`: over a connection the person has open already no key would be shown.
    const { said } = await hear(start([...own, '-a', '-x', '-T', '-S', 'none', ...options(asking), ...to(target), 'true'], 'ignore'));
    try {
      const line = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').at(-1)! : '';
      const blob = line.split(' ').at(2);
      if (!blob) throw new Trouble('away', lastLine(said) || 'The machine showed no key.');
      return { line, fingerprint: `SHA256:${createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64').replace(/=+$/, '')}` };
    } finally {
      rmSync(file, { force: true });
    }
  }

  /** What every connection to it goes with; `known`: our own file of keys the person agreed to, beside theirs. */
  async function agreed(target: Target, known: string): Promise<string[]> {
    const { known: theirs } = await resolve(target);
    return ['-a', '-x', '-T', ...options({ ...settled, StrictHostKeyChecking: 'yes', UserKnownHostsFile: [...theirs, known].map(quoted).join(' ') })];
  }

  /**
   * For a terminal of the person: a connection of its own, which stays when this core goes, and asks in that terminal where it needs a word from them. `script` begins there.
   */
  async function terminal(target: Target, known: string, script: string, distro: string | null = null): Promise<{ program: string; words: string[] }> {
    const { known: theirs } = await resolve(target);
    const asks = { ...settled, BatchMode: 'no', StrictHostKeyChecking: 'yes', UserKnownHostsFile: [...theirs, known].map(quoted).join(' ') };
    return { program, words: [...own, '-a', '-x', '-t', '-S', 'none', ...options(asks), ...to(target), distro === null ? lineFor(script) : terminalIn(distro, script)] };
  }

  /** The Linux systems of a Windows, the one it takes by itself first. `said`: why there is none, in its words. Rejects where it is no Windows. */
  async function distros(target: Target, known: string): Promise<{ all: string[]; said: string }> {
    const { code, said, printed } = await hear(start([...own, '-S', 'none', ...(await agreed(target, known)), ...to(target), listing], 'ignore'));
    const all = distrosIn(printed);
    // Only `wsl.exe` speaks so, and what it ends with when it has none to name is no word of ssh.
    if (all.length > 0 || printed.includes(0)) return { all, said: all.length > 0 ? '' : wordsIn(printed) };
    if (code === 255) throw whyNot(said, lastLine(said) || 'The connection has ended.');
    throw new NoShell(wordsIn(printed) || 'It let us in and ended at once.');
  }

  /** `distro`: it is a Windows, and all goes into this Linux of it. That stays awake as long as the connection stands. */
  async function open(target: Target, known: string, distro: string | null = null): Promise<Master> {
    const socket = path.join(folder, newId());
    // It lives as long as our end of its input: a core that is killed leaves no connection behind.
    const child = start([...own, '-M', '-S', socket, ...(await agreed(target, known)), ...to(target), distro === null ? 'exec cat' : inDistro(distro, 'cat')], 'pipe');
    child.stdin!.on('error', () => {});
    child.stdin!.write('ct-ready\n');
    let heard = Buffer.alloc(0);
    child.stderr!.on('data', (piece: Buffer) => (heard = Buffer.concat([heard, piece]).subarray(-8192)));
    let isReady = false;
    let isOver = false;
    let exit: number | null = null;
    const ended = new Promise<string>((resolve) => {
      child.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ENOENT' ? 'There is no program ssh on this computer.' : error.message));
      child.on('close', (code) => {
        exit = code;
        resolve(lastLine(textOf(heard)) || 'The connection has ended.');
      });
    }).finally(() => (isOver = true));
    const end = () => void (isOver || child.kill('SIGTERM'));

    const giveUp = setTimeout(end, openWithin);
    await Promise.race([
      ended,
      new Promise<void>((resolve) => {
        let out = '';
        child.stdout!.on('data', (piece) => {
          if (isReady) return;
          // What the person's own start files print may come before.
          out = (out + piece).slice(-8192);
          if (!/^ct-ready\s*$/m.test(out)) return;
          isReady = true;
          resolve();
        });
      }),
    ]);
    clearTimeout(giveUp);
    if (!isReady) {
      const last = await ended;
      // 255 is what ssh itself ends with. `wsl.exe` may too, but nobody else speaks in UTF-16.
      throw (exit !== null && exit !== 255) || heard.includes(0) ? new NoShell(wordsIn(heard) || last) : whyNot(heard.toString('utf8'), last);
    }

    // With no config, and with no way of its own: should the connection be gone, it must not make another one.
    const through = ['-F', '/dev/null', '-S', socket, ...options({ BatchMode: 'yes', ControlMaster: 'no', ProxyCommand: 'false', LogLevel: 'ERROR' })];
    const orEnded = async <T>(work: Promise<T>): Promise<T> => {
      const first = await Promise.race([work.then((value) => ({ value })), ended.then((words) => ({ words }))]);
      if ('words' in first) throw new Trouble('away', first.words);
      return first.value;
    };

    async function lead(host: string, port: number): Promise<Tunnel> {
      const socketPath = path.join(folder, newId());
      const ask = (what: 'forward' | 'cancel') => orEnded(hear(start([...through, '-O', what, '-L', `${socketPath}:${host}:${port}`, '--', target.host], 'ignore')));
      const { code, said } = await ask('forward');
      if (code !== 0) throw new Trouble('failed', lastLine(said) || 'ssh made no tunnel.');
      return {
        socketPath,
        async end() {
          // With the connection it has ended already.
          await ask('cancel').catch(() => {});
          rmSync(socketPath, { force: true });
        },
      };
    }

    /** Begins a script over there. `into` and `from` are its own input and output, whatever it took to get it there. */
    function begin(script: string): { child: ChildProcess; into: Writable; from: Readable } {
      if (distro === null) {
        const child = start([...through, '-T', '--', target.host, lineFor(script)], 'pipe');
        return { child, into: child.stdin!, from: child.stdout! };
      }
      const child = start([...through, '-T', '--', target.host, inDistro(distro, 'sh')], 'pipe');
      child.stdin!.on('error', () => {});
      // Whole before anything of it runs. A shell may read ahead of the line it is at, so what the script is to read goes after its first word.
      child.stdin!.write(`{ cd\necho ct-go\n${script}\nexit\n}\n`);
      const [into, from] = [new PassThrough(), new PassThrough()];
      let early = Buffer.alloc(0);
      const listen = (piece: Buffer) => {
        early = Buffer.concat([early, piece]);
        const begins = /(?:^|\n)ct-go\r?\n/.exec(early.toString('latin1'));
        if (!begins) return;
        child.stdout!.off('data', listen);
        from.write(early.subarray(begins.index + begins[0].length));
        child.stdout!.pipe(from);
        into.pipe(child.stdin!);
      };
      child.stdout!.on('data', listen);
      child.stdout!.on('close', () => from.end());
      return { child, into, from };
    }

    return {
      ended,
      end,
      async run(script, { input, within = 60_000 } = {}) {
        const { child: running, ...ways } = begin(script);
        const late = setTimeout(() => letGo(running), within);
        try {
          const { code, out: printed, said } = await orEnded(hear(running, input, ways));
          // PowerShell gives each line an end of its own.
          const out = distro === null ? printed : printed.replaceAll('\r\n', '\n');
          // 255 is ssh's own: the connection went, and its end is about to be told.
          if (code === 255) throw new Trouble('away', lastLine(said) || 'The connection has ended.');
          if (code !== 0) throw new Trouble('failed', lastLine(said) || lastLine(out) || `The machine did not answer within ${within / 1000} seconds.`);
          return out;
        } finally {
          clearTimeout(late);
          input?.destroy();
        }
      },
      start(script) {
        const { child: running, into, from } = begin(script);
        let isDropped = false;
        const closed = new Promise<number | null>((resolve, reject) => {
          running.on('error', (error) => reject(new Trouble('failed', error.message)));
          running.on('close', resolve);
        });
        const over = orEnded(closed).then((code) => {
          if (isDropped) return null;
          if (code === 255 || code === null) throw new Trouble('away', 'The connection has ended.');
          return code;
        }, (error) => { if (isDropped) return null; throw error; });
        // Whoever only listens to what it prints is not told twice.
        over.catch(() => {});
        // It may end before it has read everything.
        into.on('error', () => {});
        return { in: into, out: from, said: running.stderr!, over, drop: () => { isDropped = true; letGo(running); } };
      },
      forward: async (port) => (await lead('127.0.0.1', port)).socketPath,
      tunnel: (port) => lead('localhost', port),
    };
  }

  return { resolve, keyOf, distros, open, terminal };
}

function whyNot(said: string, last: string): Trouble {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|REVOKED HOST KEY/.test(said)) {
    // The lines about the key, without the frame around them and the advice to take the old one away.
    const lines = said.split('\n').map((line) => line.trim()).filter((line) => /^SHA256:|^Offending|has changed/.test(line));
    return new Trouble('changed-key', lines.join('\n') || last);
  }
  if (/host key is known for|Host key verification failed/.test(said)) return new Trouble('unknown-key', last);
  if (/Permission denied|Too many authentication failures|No supported authentication/.test(said)) return new Trouble('not-let-in', last);
  return new Trouble('away', last);
}
