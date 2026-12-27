import { commandOf, nameOf } from './shell.ts';

/** Which commands may be allowed by how they begin, for the card of a question and for a rule a person writes. */

/** What stands behind these is another program, code, or a computer. A yes to their beginning would be one to everything. */
const runners = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'csh', 'tcsh', 'fish', 'pwsh', 'powershell', 'cmd', 'eval', 'source', '.', 'exec', 'command', 'builtin', 'sudo', 'doas', 'su', 'env', 'nohup', 'nice', 'ionice', 'time', 'timeout', 'stdbuf',
  'setsid', 'script', 'expect', 'xargs', 'parallel', 'watch', 'entr', 'nodemon', 'caffeinate', 'npx', 'pnpx', 'bunx', 'uvx', 'pipx', 'uv', 'deno', 'bun', 'osascript', 'awk', 'gawk', 'sed', 'vi', 'vim', 'nvim', 'emacs', 'ed',
  'less', 'more', 'man', 'find', 'fd', 'ssh', 'scp', 'sftp', 'rsync', 'docker', 'podman', 'nerdctl', 'kubectl', 'helm', 'vagrant', 'tmux', 'screen', 'at', 'crontab', 'launchctl', 'systemctl', 'open', 'xdg-open', 'gdb', 'lldb', 'strace', 'busybox', 'tar',
  'coproc', 'noglob', 'nocorrect', 'trap', 'alias', 'export', 'set', 'bind', 'repeat', 'function', 'if', 'for', 'while', 'until', 'case', 'select',
]);
/** These run a file: then it is that file, and never code in the words. */
const interpreters = new Set(['node', 'python', 'python2', 'python3', 'ruby', 'perl', 'php', 'lua', 'Rscript', 'julia', 'tsx', 'ts-node']);
/** By their beginning they reach too far to be offered. A person may still write such a rule. */
const wide = new Set(['rm', 'rmdir', 'mv', 'cp', 'dd', 'ln', 'tee', 'chmod', 'chown', 'kill', 'killall', 'pkill', 'curl', 'wget', 'nc', 'shred', 'truncate', 'mkfs', 'diskutil', 'security', 'defaults', 'reboot', 'shutdown', 'printenv', 'echo', 'cd']);

/** Programs whose second word says what they do. Null: any word; else only these, for an unknown one may be an alias that starts anything. */
const does: Record<string, ReadonlySet<string> | null> = {
  git: new Set(['add', 'commit', 'status', 'log', 'diff', 'show', 'branch', 'switch', 'checkout', 'restore', 'stash', 'tag', 'merge', 'pull', 'push', 'fetch', 'cherry-pick', 'revert', 'reset', 'rm', 'mv', 'blame', 'rev-parse', 'ls-files', 'describe', 'shortlog', 'reflog', 'worktree']),
  npm: null, pnpm: null, yarn: null, cargo: null, go: new Set(['test', 'build', 'vet', 'fmt', 'mod', 'list', 'doc']), make: null, just: null, gradle: null, gradlew: null, mvn: null, mvnw: null, dotnet: null, swift: null, flutter: null, dart: null, composer: null, bundle: null, rake: null, rails: null, mix: null,
  gh: null, terraform: null, pip: null, pip3: null, poetry: null, brew: null, turbo: null, nx: null, xcodebuild: null,
};
/** Of those: what fetches or runs something that the words behind it name. */
const runsMore = /^(?:exec|x|dlx|init|create|install|i|add|ci|link|config|explore|run-script|tool|generate|get|plugin|plugins|console|apply|destroy|alias|extension|api)$/;
/** These have another word before it says what happens. */
const inTwo: Record<string, RegExp> = { npm: /^run$/, pnpm: /^run$/, yarn: /^run$/, gh: /./, nx: /^run$/ };

/** Long options that name a program, code, a file of settings or one to write to. Git takes the beginning of one for it, too. */
const leading = ['exec', 'exec-path', 'eval', 'command', 'config', 'config-file', 'upload-pack', 'receive-pack', 'ext-diff', 'textconv', 'open-files-in-pager', 'output', 'script-shell', 'node-options', 'require', 'import', 'loader', 'experimental-loader', 'toolexec', 'vettool', 'overlay', 'modfile', 'plugin', 'file', 'makefile', 'directory', 'prefix', 'userconfig', 'globalconfig', 'shell', 'editor', 'pager', 'use-compress-program', 'compress-program', 'to-command', 'rsh', 'env-file', 'init-file', 'preload', 'manifest-path', 'git-dir', 'work-tree', 'template', 'pre', 'hostname-bin'];
const short: Record<string, RegExp> = { git: /^-(?:c|C|x|O|u)/, make: /^-[a-zA-Z]*[fCIE]/, gradle: /^-[IbcpD]/, gradlew: /^-[IbcpD]/, mvn: /^-[fsD]/, mvnw: /^-[fsD]/, npm: /^-C/, pnpm: /^-C/ };

function leadsOn(program: string, word: string): boolean {
  if (program === 'make' && word.includes('=')) return true;
  if (/^--?[a-z]/.test(word)) {
    const name = word.replace(/^--?/, '').split('=')[0]!;
    if (leading.includes(name) || (program === 'git' && word.startsWith('--') && name.length > 1 && leading.some((one) => one.startsWith(name)))) return true;
  }
  return short[program]?.test(word) ?? false;
}

/** Whether a command does no more than its beginning says: none of its words names something else to run. */
export function staysWithin(words: string[]): boolean {
  const program = nameOf(words[0]);
  // Behind an interpreter and its file stands only what that file is told.
  return !runners.has(program) && (interpreters.has(program) || !words.slice(1).some((word) => leadsOn(program, word)));
}

/** A rule that allows all that begins so would allow anything at all. */
export function reachesTooFar(words: string[]): boolean {
  const program = nameOf(words[0]);
  if (runners.has(program)) return true;
  if (interpreters.has(program)) return words[1] === undefined || words[1].startsWith('-') || !/[./]/.test(words[1]);
  if (!Object.hasOwn(does, program)) return !staysWithin(words);
  const [, what, more] = words;
  const known = does[program];
  if (what === undefined || !/^[a-z][\w:-]*$/i.test(what) || (known ? !known.has(what) : runsMore.test(what))) return true;
  return (inTwo[program]?.test(what) === true && (more === undefined || more.startsWith('-') || runsMore.test(more))) || !staysWithin(words);
}

/** How much of a simple command says what it does, such as `npm test` of `npm test -- a.ts`. Null: nothing of it may be offered. */
export function beginningOf(line: string): string[] | null {
  const words = commandOf(line)?.words;
  const program = nameOf(words?.[0]);
  if (!words || wide.has(program)) return null;
  const count = interpreters.has(program) ? 2 : !Object.hasOwn(does, program) ? 1 : inTwo[program]?.test(words[1] ?? '') ? 3 : 2;
  const beginning = words.slice(0, count);
  // What needs quotes is no name of a command, and could not be shown as what it is.
  return words.length >= count && beginning.every((word) => /^[\w@%+:,./-]+$/.test(word)) && !reachesTooFar(beginning) && staysWithin(words) ? beginning : null;
}

/** The words of a rule as a person writes it; null: this is no beginning of one command. */
export function wordsOfRule(text: string): string[] | null {
  const command = commandOf(text.replace(/\s*(?:…|\*)$/, ''));
  return command && !command.hasPattern ? command.words : null;
}
export const begins = (words: string[], beginning: string[]): boolean => beginning.length <= words.length && beginning.every((word, at) => word === words[at]);
