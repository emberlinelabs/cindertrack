import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { MachineState } from '../../protocol/machines.ts';
import { newId } from '../../protocol/ids.ts';
import type { Target } from './hosts.ts';

/** Why a machine cannot be reached, as the state it is in from now on. */
export class Trouble extends Error {
  state: MachineState;
  constructor(state: MachineState, words: string) {
    super(words);
    this.state = state;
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
  /** A socket of ours that leads to this port of the machine's own `127.0.0.1`. */
  forward(port: number): Promise<string>;
  /** Settles with the last words of ssh when the connection has ended, for whatever reason. */
  ended: Promise<string>;
  end(): void;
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

  function hear(child: ChildProcess, input?: Readable): Promise<{ code: number | null; out: string; said: string }> {
    return new Promise((resolve, reject) => {
      const pieces = { out: [] as Buffer[], said: [] as Buffer[] };
      let bytes = 0;
      const keep = (name: 'out' | 'said') => (piece: Buffer) => {
        bytes += piece.length;
        if (bytes > mostSaid) return void child.kill('SIGKILL');
        pieces[name].push(piece);
      };
      child.stdout!.on('data', keep('out'));
      child.stderr!.on('data', keep('said'));
      child.on('error', (error: NodeJS.ErrnoException) => reject(new Trouble('failed', error.code === 'ENOENT' ? 'There is no program ssh on this computer.' : error.message)));
      child.on('close', (code) => resolve({ code, out: Buffer.concat(pieces.out).toString('utf8'), said: Buffer.concat(pieces.said).toString('utf8') }));
      if (!input) return;
      // It may end before it has read everything; its code says why.
      child.stdin!.on('error', () => {});
      input.on('error', () => child.kill('SIGKILL'));
      input.pipe(child.stdin!);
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

  /** `known`: our own file of keys the person agreed to, beside theirs. */
  async function open(target: Target, known: string): Promise<Master> {
    const { known: theirs } = await resolve(target);
    const socket = path.join(folder, newId());
    const names = [...theirs, known].map(quoted).join(' ');
    const child = start([
      ...own, '-a', '-x', '-T', '-M', '-S', socket, ...options({ ...settled, StrictHostKeyChecking: 'yes', UserKnownHostsFile: names }), ...to(target),
      // It lives as long as our end of its input: a core that is killed leaves no connection behind.
      'echo ct-ready; exec cat',
    ], 'pipe');
    child.stdin!.on('error', () => {});
    let said = '';
    child.stderr!.on('data', (piece) => (said = (said + piece).slice(-8192)));
    let isReady = false;
    let isOver = false;
    const ended = new Promise<string>((resolve) => {
      child.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ENOENT' ? 'There is no program ssh on this computer.' : error.message));
      child.on('close', () => resolve(lastLine(said) || 'The connection has ended.'));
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
    if (!isReady) throw whyNot(said, await ended);

    // With no config, and with no way of its own: should the connection be gone, it must not make another one.
    const through = ['-F', '/dev/null', '-S', socket, ...options({ BatchMode: 'yes', ControlMaster: 'no', ProxyCommand: 'false', LogLevel: 'ERROR' })];
    const orEnded = async <T>(work: Promise<T>): Promise<T> => {
      const first = await Promise.race([work.then((value) => ({ value })), ended.then((words) => ({ words }))]);
      if ('words' in first) throw new Trouble('away', first.words);
      return first.value;
    };

    return {
      ended,
      end,
      async run(script, { input, within = 60_000 } = {}) {
        // As one word in single quotes, which every login shell takes as it is.
        if (script.includes("'")) throw new Error('A script for another machine holds a single quote');
        const running = start([...through, '-T', '--', target.host, `sh -c '${script}'`], input ? 'pipe' : 'ignore');
        const late = setTimeout(() => running.kill('SIGKILL'), within);
        try {
          const { code, out, said } = await orEnded(hear(running, input));
          // 255 is ssh's own: the connection went, and its end is about to be told.
          if (code === 255) throw new Trouble('away', lastLine(said) || 'The connection has ended.');
          if (code !== 0) throw new Trouble('failed', lastLine(said) || lastLine(out) || `The machine did not answer within ${within / 1000} seconds.`);
          return out;
        } finally {
          clearTimeout(late);
          input?.destroy();
        }
      },
      async forward(port) {
        const here = path.join(folder, newId());
        const { code, said } = await orEnded(hear(start([...through, '-O', 'forward', '-L', `${here}:127.0.0.1:${port}`, '--', target.host], 'ignore')));
        if (code !== 0) throw new Trouble('failed', lastLine(said) || 'ssh made no tunnel.');
        return here;
      },
    };
  }

  return { resolve, keyOf, open };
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
