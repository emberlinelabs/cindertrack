import { stripVTControlCharacters } from 'node:util';
import type { Master } from './ssh.ts';

/**
 * A Linux inside a Windows (WSL). What comes in over ssh is the Windows, and each thing we run goes through its `wsl.exe`. All of this was read in the
 * sources of WSL and of the ssh server of Windows on 2026-12-29. shortcut: nobody has tried it on a real Windows yet; do that before it is relied on.
 */

/** As WSL lets a Linux be called (`s_ValidateDistroName`), but for a dash at the front, which would be an option. */
const named = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,255}$/;
/** Programs bring these along for themselves, and nobody's code is in them. */
const ofPrograms = /^(?:docker-desktop|rancher-desktop|podman-)/;

export const listing = 'wsl.exe --list --verbose';

/**
 * The line that begins a program in one of them. cmd or PowerShell takes it apart and then `wsl.exe`, each in its own way. So nothing stands in it that
 * any of them reads as more than a letter, and a script goes in by the input of `sh` instead.
 */
export function inDistro(distro: string, program: 'sh' | 'cat' | 'bash'): string {
  if (!named.test(distro)) throw new Error(`A strange Linux: ${JSON.stringify(distro.slice(0, 40))}`);
  return `wsl.exe -d ${distro} --exec ${program}`;
}
/**
 * The same for a script whose input is the person's terminal, so that it cannot come in by that. It goes along as letters and digits, and between two double quotes cmd and
 * PowerShell leave the few signs around it alone.
 */
export const terminalIn = (distro: string, script: string): string =>
  `${inDistro(distro, 'bash')} -c "bash <(echo ${Buffer.from(script).toString('base64')}|base64 -d)"`;

/** Those in the list that `listing` prints, the one Windows takes by itself first. */
export function distrosIn(printed: Buffer): string[] {
  // UTF-16, of which PowerShell may have made something between the two. The names hold only letters that are one byte and a zero in it.
  const lines = printed.toString('latin1').replaceAll('\0', '').split(/[\r\n]+/);
  const all = lines.flatMap((line) => {
    const [, star, name] = /^\s*(\*?)\s*(\S+)\s+\S.*\s[12]\s*$/.exec(line) ?? [];
    return name && named.test(name) && !ofPrograms.test(name) ? [{ name, isFirst: star === '*' }] : [];
  });
  return all.toSorted((a, b) => Number(b.isFirst) - Number(a.isFirst)).map(({ name }) => name);
}

/** What `wsl.exe` says of itself comes in UTF-16, and what is run in a Linux as it is. */
export const textOf = (printed: Buffer): string => printed.toString(printed.includes(0) ? 'utf16le' : 'utf8');
/** Its first line of words, for where there is no list. PowerShell gives them colours. */
export const wordsIn = (printed: Buffer): string => stripVTControlCharacters(textOf(printed)).split(/[\r\n]+/).map((line) => line.trim()).find(Boolean) ?? '';

/**
 * Windows ends a Linux some seconds after the last program of Windows in it has ended, whatever still runs there. What came in over ssh is no such
 * program for long: its ssh server ends all of that with the connection. So one is started from inside, by the door that WSL's own init keeps for it.
 * It waits as long as anything of CinderTrack runs in that Linux and ends after that. No setting of Windows is changed.
 */
const waiting = `# Keeps this Linux awake while anything of CinderTrack runs in it.
echo $$ >"$0.pid"
all() { ps -axww -o command= 2>/dev/null || cat /proc/[0-9]*/cmdline 2>/dev/null | tr "\\000" "\\n"; }
while all | grep -qE "cindertrack(/app/[^/]+)?/(dist/|cindertrack[.]mjs)"; do sleep 5; done`;

/** Whether that Linux stays awake without us from now on. */
export async function holdLinux(master: Master): Promise<boolean> {
  const out = await master.run(`cd "$HOME" || exit 1
f=.cindertrack/keep-linux.sh
# The number may be that of something else by now.
held() { p=$(cat $f.pid 2>/dev/null) && [ -n "$p" ] && { cat /proc/$p/cmdline 2>/dev/null || ps -ww -o command= -p $p; } 2>/dev/null | grep -q keep-linux; }
if ! held; then
  (umask 077; mkdir -p .cindertrack; cat >$f <<"END"
${waiting}
END
  )
  rm -f $f.pid
  w=$(wslpath -u C:/Windows/System32/wsl.exe 2>/dev/null)
  [ -x "$w" ] || w=/mnt/c/Windows/System32/wsl.exe
  : >$f.begins
  (cd /; WSL_INTEROP=/run/WSL/1_interop nohup "$w" -d "$WSL_DISTRO_NAME" --exec sh "$HOME/$f"; rm -f "$HOME/$f.begins") </dev/null >/dev/null 2>&1 &
  # It may take Windows some seconds. One that could not be started has ended by then.
  for try in 1 2 3 4 5 6 7 8 9 10; do held || [ ! -e $f.begins ] && break; sleep 1; done
fi
held && echo "ct-held yes"
exit 0`);
  return /^ct-held yes$/m.test(out);
}
