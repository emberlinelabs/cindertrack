// One program in a terminal of its own.

import { chmodSync, existsSync, statSync, write } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { spawn, type IPty } from 'node-pty';
import type { Run } from './socket.ts';

const isMac = process.platform === 'darwin';

/** The package comes without the right to run its helper, and npm may not have let its install script or ours put that right. */
export function mendHelper(): void {
  const helper = path.join(createRequire(import.meta.url).resolve('node-pty/package.json'), `../prebuilds/darwin-${process.arch}/spawn-helper`);
  if (!isMac || !existsSync(helper) || statSync(helper).mode & 0o100) return;
  chmodSync(helper, 0o755);
}

/** The person's own, as the computer has it: `SHELL` may be that of an agent or a script the core was started by. */
export const loginShell = (): string => userInfo().shell || (isMac ? '/bin/zsh' : '/bin/bash');

/** What the session of the person gives every program; all else comes from the start files of the shell. */
const handedOn = [
  'USER', 'LOGNAME', 'TMPDIR', 'TZ', 'SSH_AUTH_SOCK', '__CF_USER_TEXT_ENCODING',
  'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS',
  'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'XDG_DATA_DIRS', 'XDG_CONFIG_DIRS',
];

/**
 * Named one by one instead of taking out what is known to do harm: the core may have been started by `npm run`, by an agent or in another
 * terminal, and each leaves names behind that make a program believe it runs in there.
 */
export function shellEnvironment(own: NodeJS.ProcessEnv, shell: string): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of handedOn) if (own[name]) environment[name] = own[name];
  return {
    ...environment,
    HOME: homedir(),
    SHELL: shell,
    PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    // Without one of UTF-8, letters beyond ASCII come out as question marks. Whoever wants another language sets it in the start files.
    LANG: /utf-?8/i.test(own.LANG ?? '') ? own.LANG! : isMac ? 'en_US.UTF-8' : 'C.UTF-8',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  };
}

export type Pty = ReturnType<typeof startPty>;

export function startPty(parts: { folder: string; cols: number; rows: number; run?: Run; /** Of the project: over what the person's shell has. */ environment?: Record<string, string>; printed(bytes: Buffer): void; over(exitCode: number): void }) {
  mendHelper();
  const shell = loginShell();
  const { program, words, environment } = parts.run ?? { program: shell, words: ['-l'], environment: shellEnvironment(process.env, shell) };
  const pty = spawn(program, words, {
    cwd: parts.folder,
    cols: parts.cols,
    rows: parts.rows,
    env: { ...environment, ...parts.environment, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    // Bytes as they come: a letter may be cut in two.
    encoding: null,
  }) as IPty & { fd: number; on(event: 'close', listener: () => void): void };

  let isOpen = true;
  const waiting: Buffer[] = [];
  let again: NodeJS.Timeout | undefined;

  /**
   * In place of the package's own `write`, which asks again without a pause while a program does not read its keys: one paste into a
   * program that sleeps would keep this process, and with it all shells, at full load.
   */
  function pass(): void {
    const bytes = waiting[0];
    if (!isOpen || !bytes) return;
    write(pty.fd, bytes, (error, count) => {
      if (error && error.code !== 'EAGAIN') return void (waiting.length = 0);
      if (error) return void (again = setTimeout(pass, 10));
      if (count < bytes.length) waiting[0] = bytes.subarray(count);
      else waiting.shift();
      pass();
    });
  }

  // On macOS a read gives 1 KB at most; those of one round go on together.
  let printed: Buffer[] = [];
  function goOn(): void {
    if (printed.length === 0) return;
    const bytes = Buffer.concat(printed);
    printed = [];
    parts.printed(bytes);
  }
  pty.onData((data) => {
    if (printed.push(data as unknown as Buffer) === 1) setImmediate(goOn);
  });
  // The file is closed from here on, and its number may soon be that of another shell.
  pty.on('close', () => {
    isOpen = false;
    clearTimeout(again);
  });
  // shortcut: a shell that ends while it is held back loses what it had not handed over yet, 200 ms later and at most some KB; node-pty tells
  // of the end only afterwards. To be mended there.
  pty.onExit(({ exitCode, signal }) => {
    goOn();
    parts.over(signal ? 128 + signal : exitCode);
  });

  return {
    pid: pty.pid,
    /** What runs in it, null when the shell waits for a command. */
    program(): string | null {
      const name = isOpen ? path.basename(pty.process).replace(/^-/, '') : '';
      return name === '' || (!parts.run && name === path.basename(shell)) ? null : name;
    },
    write(bytes: Buffer): void {
      if (waiting.push(bytes) === 1) pass();
    },
    resize(cols: number, rows: number): void {
      if (isOpen) pty.resize(cols, rows);
    },
    hold: (): void => pty.pause(),
    letGo: (): void => pty.resume(),
    /** As closing a window does; a shell that will not go is made to. Its programs lose their terminal with it. */
    end(): void {
      pty.resume();
      pty.kill('SIGHUP');
      const force = setTimeout(() => pty.kill('SIGKILL'), 3_000);
      pty.onExit(() => clearTimeout(force));
    },
  };
}
