/**
 * Plays a Windows with WSL behind the real sshd of `ssh-house.ts`, as far as its sources tell (`wsl.ts`). It is what sshd starts for each command:
 * `node windows.ts <folder>`. `<folder>/windows.json` says what it has. A Linux in it is this computer, with the home folder of the house.
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface Windows {
  /** The first is the one it takes by itself. */
  distros: string[];
  /** In place of a list. */
  says?: string;
  /** After so many milliseconds without a program of Windows in it a Linux is ended, whatever runs there. */
  idle: number;
  /** Whether a program of Windows can be started from inside. */
  interop: boolean;
}

const [folder = '', program, ...words] = process.argv.slice(2);

async function main(): Promise<void> {
  if (program === 'wslpath') return console.log(path.join(folder, 'bin/wsl.exe'));
  if (program === 'wsl.exe') return its().interop ? wsl(words, process.env.WSL_INTEROP === '/run/WSL/1_interop') : end(1, 'cannot execute binary file: Exec format error');
  if (program === 'idle') return idle(words[0]!);
  const line = process.env.SSH_ORIGINAL_COMMAND ?? '';
  // Between two double quotes, at the end of a line for a terminal, fewer signs count.
  const [, before = '', inside] = /^([^"]*)(?: "([^"$`%!^'\\]*)")?$/.exec(line) ?? [];
  // Each of these means something to cmd or to PowerShell, or is taken apart by `wsl.exe`.
  if (before === '' || /[^\w. -]/.test(before)) return end(99, `Windows may read this line otherwise: ${line}`);
  const [name, ...asked] = [...before.split(' '), ...(inside === undefined ? [] : [inside])];
  if (name !== 'wsl.exe') return end(1, `'${name}' is not recognized as an internal or external command,\r\noperable program or batch file.\r`);
  return wsl(asked, false);
}
function its(): Windows {
  return JSON.parse(readFileSync(path.join(folder, 'windows.json'), 'utf8'));
}
function end(code: number, said: string | Buffer): void {
  process.stderr.write(typeof said === 'string' ? `${said}\n` : said);
  process.exitCode = code;
}
const wide = (text: string) => Buffer.from(`${text}\r\n`, 'utf16le');
const openIn = (distro: string) => path.join(folder, 'open', distro);

/** `isOutside`: started by the door of WSL's own init, so it does not end with the connection. */
function wsl(asked: string[], isOutside: boolean): void {
  const { distros, says } = its();
  if (asked.join(' ') === '--list --verbose') {
    if (says !== undefined) return end(255, wide(says));
    return void process.stdout.write(wide(['  NAME                   STATE           VERSION', ...distros.map((name, at) => `${at === 0 ? '*' : ' '} ${name.padEnd(23)}Running         2`)].join('\r\n')));
  }
  const [flag, distro = '', exec, what = '', ...more] = asked;
  if (flag !== '-d' || exec !== '--exec') return end(255, wide(`Invalid command line argument: ${asked.join(' ')}`));
  if (!distros.includes(distro)) return end(255, wide('There is no distribution with the supplied name.\r\nError code: Wsl/Service/WSL_E_DISTRO_NOT_FOUND'));
  mkdirSync(openIn(distro), { recursive: true });
  const mine = path.join(openIn(distro), String(process.pid));
  writeFileSync(mine, '');
  // One that reads its input in blocks, as in Debian and Ubuntu.
  const shell = existsSync('/bin/dash') ? '/bin/dash' : '/bin/sh';
  const child = spawn(what === 'sh' ? shell : what, more, { cwd: '/', stdio: 'inherit', env: { ...process.env, PATH: `${path.join(folder, 'bin')}:${process.env.PATH}`, WSL_DISTRO_NAME: distro, WSL_INTEROP: `/run/WSL/${process.pid}_interop` } });
  const over = (code: number) => {
    rmSync(mine, { force: true });
    spawn(process.execPath, [import.meta.filename, folder, 'idle', distro], { detached: true, stdio: 'ignore' }).unref();
    process.exit(code);
  };
  child.on('error', (error) => (end(1, error.message), over(1)));
  child.on('exit', (code) => over(code ?? 1));
  // sshd there ends every program that came in with a connection when that goes. What runs in the Linux is none.
  const from = process.ppid;
  if (!isOutside) setInterval(() => process.ppid !== from && over(1), 50);
}

async function idle(distro: string): Promise<void> {
  await new Promise((done) => setTimeout(done, its().idle));
  const isOpen = existsSync(openIn(distro)) && readdirSync(openIn(distro)).some((pid) => {
    try {
      return process.kill(Number(pid), 0);
    } catch {
      return false;
    }
  });
  if (!isOpen) endLinux(folder);
  appendFileSync(path.join(folder, 'windows.log'), `${distro} ${isOpen ? 'stays' : 'is ended'}\n`);
}

/** All that runs in the home folder of the house. */
export function endLinux(of: string): void {
  const all = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n');
  for (const line of all) {
    if (!line.includes(`${of}/home/`) || line.includes('windows.ts')) continue;
    try {
      process.kill(Number.parseInt(line, 10), 'SIGKILL');
    } catch { /* It has ended by itself. */ }
  }
}

if (import.meta.main) await main();
