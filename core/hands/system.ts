import { Trouble } from '../machines/ssh.ts';
import type { Shell } from './command.ts';
import type { Reach } from './reach.ts';
import { environment, system } from './scripts.ts';

/** What is known of another computer as long as its connection stands. Nothing of it is written down: keys may stand in its environment. */
export interface System extends Shell {
  /** Such as "Ubuntu 24.04.3 LTS, x86_64". */
  called: string;
  isMac: boolean;
  home: string;
  hasGit: boolean;
}

/** Of the shell that was asked itself, or of our way to it. */
const ofItself = /^(?:_|SHLVL|PWD|OLDPWD|TERM|SSH_\w+)$/;
/** Nobody sits there to page through something, or to type a password. */
const plain = { TERM: 'dumb', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' };
/** The files with which a shell starts can do anything, such as wait for ever. */
const shellWithin = 15_000;

/** `$SHELL` as somebody has it who sits there; where that says nothing, as a login has it, and at last what `sshd` gives. */
async function environmentOf(reach: Reach): Promise<Record<string, string>> {
  for (const how of ['-ilc', '-lc']) {
    const said = await reach.ask(environment, [how], { within: shellWithin, most: 1024 * 1024 }).then(({ out }) => String(out), () => '');
    const text = said.slice(said.lastIndexOf('ct-begin') + 'ct-begin'.length, said.lastIndexOf('ct-end'));
    if (!said.includes('ct-begin') || !text.includes('PATH=')) continue;
    const all = text.includes('\0') ? text.split('\0') : text.split(/\n(?=[A-Za-z_]\w*=)/);
    return Object.fromEntries(all.flatMap((one) => { const [, name, value] = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(one) ?? []; return name && !ofItself.test(name) ? [[name, value!]] : []; }));
  }
  return {};
}

/** Asked once for each connection. Rejects with `Trouble`. */
export async function lookAround(reach: Reach): Promise<System> {
  const { out, said } = await reach.ask(system, []);
  const of = (name: string) => new RegExp(`^ct-${name} (.*)$`, 'm').exec(String(out))?.[1]?.trim() ?? '';
  // Such as a Windows, which has no `sh` of its own.
  if (!of('system')) throw new Trouble('failed', said.trim().split('\n').at(-1) || 'There is no "sh" on that computer, and this way needs one.');
  const environment = await environmentOf(reach);
  const isMac = of('system') === 'Darwin';
  const home = environment.HOME ?? of('home');
  return {
    called: `${isMac ? `macOS ${of('mac')}` : of('called') || of('system')}, ${of('machine')}`,
    isMac, home, hasGit: of('git') !== '',
    shell: of('bash') || 'sh',
    environment: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: home, ...environment, ...plain },
  };
}
