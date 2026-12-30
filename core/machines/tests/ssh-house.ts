// Another machine: an `sshd` of our own on this computer, with a home folder, keys and a config of its own. The person's `~/.ssh` is never read.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import { endRunners } from '../../chats/tests/world.ts';
import type { Build } from '../node.ts';
import { endLinux, type Windows } from './windows.ts';

export const sshd = '/usr/sbin/sshd';
/** Why these tests cannot run here, false when they can. */
export const skip = existsSync(sshd) && process.platform !== 'win32' ? false : `There is no ${sshd} here`;
const next = path.join(import.meta.dirname, '../../..');

/** Waits for a condition, never for a time. */
export async function until<T>(what: string, holds: () => T | Promise<T>): Promise<NonNullable<T>> {
  const giveUp = performance.now() + 90_000;
  for (;;) {
    const value = await holds();
    if (value) return value as NonNullable<T>;
    if (performance.now() > giveUp) assert.fail(`This never came: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

export type SshHouse = Awaited<ReturnType<typeof openSshHouse>>;

/** `environment`: what a shell there has besides. `windows`: it is a Windows, with these Linux systems in it. */
export async function openSshHouse(environment: Record<string, string> = {}, windows?: Windows) {
  // Short, because a socket's path may have 104 bytes.
  const folder = realpathSync(mkdtempSync('/tmp/ct-ssh-'));
  const home = path.join(folder, 'home');
  mkdirSync(home);
  const at = (name: string) => path.join(folder, name);
  const key = (name: string) => execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', at(name)]);
  key('host-key');
  key('user-key');
  writeFileSync(at('may-in'), readFileSync(at('user-key.pub')));
  const port = await freePort();
  /** Where a shell there finds programs before those of the system. */
  const findsIn = (...folders: string[]) => {
    for (const file of ['.zprofile', '.bash_profile', '.profile']) writeFileSync(path.join(home, file), `export PATH="${[...folders, '/usr/bin:/bin:/usr/sbin:/sbin'].join(':')}"\n`);
  };
  // The Node of these tests by itself: beside it may lie a `cindertrack` of the person's.
  const node = at('node');
  mkdirSync(node);
  symlinkSync(process.execPath, path.join(node, 'node'));
  const plays = [process.execPath, path.join(import.meta.dirname, 'windows.ts'), folder].join(' ');
  const has = (next: Windows) => writeFileSync(at('windows.json'), JSON.stringify(next));
  if (windows) {
    has(windows);
    mkdirSync(at('bin'));
    // As they are found from inside a Linux, which sees no program but its own.
    for (const name of ['wsl.exe', 'wslpath']) writeFileSync(at(`bin/${name}`), `#!/bin/sh\nexec ${plays} ${name} "$@"\n`, { mode: 0o755 });
    writeFileSync(at('bin/ps'), `#!/bin/sh\n/bin/ps "$@" | grep -F "${home}/"\n`, { mode: 0o755 });
  }
  findsIn(node);
  const theirs = { HOME: home, CINDERTRACK_PORT: '0', CINDERTRACK_TEST_ADAPTERS: '1', CLAUDE_CONFIG_DIR: at('none'), CODEX_HOME: at('none'), PI_CODING_AGENT_DIR: at('none'), ...environment };
  writeFileSync(at('sshd_config'), [
    `Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${at('host-key')}`, `AuthorizedKeysFile ${at('may-in')}`, 'PidFile none', 'StrictModes no', 'UsePAM no',
    'PasswordAuthentication no', 'KbdInteractiveAuthentication no', `SetEnv ${Object.entries(theirs).map(([name, value]) => `${name}=${value}`).join(' ')}`,
    ...(windows ? [`ForceCommand ${plays}`] : []),
  ].join('\n'));
  const config = at('config');
  const block = (name: string) => [
    `Host ${name}`, '  HostName 127.0.0.1', `  Port ${port}`, `  IdentityFile ${at('user-key')}`, '  IdentitiesOnly yes', '  IdentityAgent none', `  UserKnownHostsFile ${at('theirs')}`, '  GlobalKnownHostsFile /dev/null',
  ];
  writeFileSync(config, [...block('box'), ...block('same-box'), 'Host nowhere', '  HostName 127.0.0.1', '  Port 1', `  UserKnownHostsFile ${at('theirs')}`, ''].join('\n'));

  let daemon: ChildProcess | null = null;
  let said = '';
  async function up(): Promise<void> {
    daemon = spawn(sshd, ['-D', '-e', '-f', at('sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] });
    daemon.stderr!.on('data', (piece) => (said += piece));
    await until('sshd listens', () => new Promise<boolean>((resolve) => {
      const socket = connect(port, '127.0.0.1');
      socket.on('connect', () => (socket.destroy(), resolve(true)));
      socket.on('error', () => resolve(false));
    }));
  }
  /** Those that serve a connection are processes of their own, two for each, and live on when sshd ends. */
  const servants = () => execFileSync('sh', ['-c', `lsof -nP -t -a -c sshd-sess -iTCP:${port} || true`], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  async function down(): Promise<void> {
    if (!daemon || daemon.exitCode !== null) return;
    const all = servants();
    daemon.kill('SIGKILL');
    await once(daemon, 'exit');
    for (const pid of all) try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended by itself. */ }
    daemon = null;
  }
  await up();

  /** What `~/.cindertrack/door.json` there says: null when no core runs. */
  const door = (): { address: string; secret: string } | null => {
    try {
      return JSON.parse(readFileSync(path.join(home, '.cindertrack/door.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  /** The core there ends, as when somebody ends it over there. */
  async function end(): Promise<void> {
    const pid = door() && Number(execFileSync('sh', ['-c', `lsof -nP -t -iTCP:${new URL(door()!.address).port} -sTCP:LISTEN || true`], { encoding: 'utf8' }));
    if (!pid) return;
    process.kill(pid, 'SIGTERM');
    await until('the core there has ended', () => { try { process.kill(pid, 0); return false; } catch { return true; } });
  }
  return {
    folder, home, config, port, up, down, door, findsIn, node, /** What that Windows has from now on. */ has,
    /** What became of a Linux each time that nothing came in any more: it `stays` or `is ended`. */
    /** Whether a connection still stands in that Windows, or it has yet to look what became of a Linux after one. */
    looks: () => execFileSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8' }).split('\n').some((line) => line.endsWith(`windows.ts ${folder}`) || line.includes(`windows.ts ${folder} idle `)),
    idled: () => (existsSync(at('windows.log')) ? readFileSync(at('windows.log'), 'utf8').split('\n').filter(Boolean) : []),
    known: at('theirs'),
    said: () => said,
    /** Its line for a file of known hosts, as if the person had been there before. */
    trust: () => writeFileSync(at('theirs'), `[127.0.0.1]:${port} ${readFileSync(at('host-key.pub'), 'utf8').split(' ').slice(0, 2).join(' ')}\n`),
    /** Cuts all connections; new ones come in. */
    async cut(): Promise<void> {
      for (const pid of servants()) try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended by itself. */ }
    },
    newKey(): void {
      rmSync(at('host-key'));
      rmSync(at('host-key.pub'));
      key('host-key');
    },
    /** The app as one file, of any version. It only leads to this checkout: a real one would have to be built first. */
    pack(version = '2.0.0-test'): string {
      const from = at(`pack-${version}/package`);
      mkdirSync(from, { recursive: true });
      writeFileSync(path.join(from, 'cindertrack.mjs'), `process.env.CT_TEST_VERSION = ${JSON.stringify(version)};\nawait import(${JSON.stringify(path.join(next, 'core/machines/tests/command.ts'))});\n`);
      const file = at(`cindertrack-${version}.tgz`);
      execFileSync('tar', ['-czf', file, '-C', path.dirname(from), 'package']);
      return file;
    },
    /** Its makers' build of Node, for the system of these tests. It only leads to the Node of these tests, and `says` what it is told to. */
    nodeBuild(version = 'v99.0.0', says = `echo ${version.slice(1)}`): Build {
      const name = `node-${version}-${process.platform}-${process.arch}`;
      const from = at(`builds/${version}/${name}`);
      for (const part of ['bin', 'lib', 'include']) mkdirSync(path.join(from, part), { recursive: true });
      const real = process.execPath;
      // What a CinderTrack finds programs by that was started with it.
      writeFileSync(path.join(from, 'bin/node'), `#!/bin/sh\n[ "$1 $2" = "-p process.versions.node" ] && { ${says}; exit; }\ncase "$*" in *" start") echo "$PATH" >"$HOME/path-at-start";; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
      writeFileSync(path.join(from, 'LICENSE'), 'MIT');
      const file = at(`${name}.tar.gz`);
      execFileSync('tar', ['-czf', file, '-C', path.dirname(from), name]);
      const bytes = readFileSync(file);
      return { version, file, sum: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
    },
    end,
    async close(): Promise<void> {
      await end();
      endRunners(path.join(home, '.cindertrack'));
      await down();
      if (windows) endLinux(folder);
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
