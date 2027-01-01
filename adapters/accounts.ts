import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { furnish } from './claude/account.ts';
import { alsoIn } from './codex/account.ts';
import { put } from './put.ts';

/**
 * Several sign-ins of one person with the same agent, each in a folder of its own. It is asked before the code of an agent is loaded, so it stands here and not with the agent. `Abilities.accounts` says the same to everybody else.
 */

/** Its maker has no word for that: the account is a `HOME` of its own, in which only what belongs to the sign-in is its own. */
interface HomeKind {
  /** What of the home folder is of the sign-in, and never the person's own there. */
  own: string;
  /** What in it is the person's all the same, for every account. */
  shared: string[];
  /** The same, each as a copy: on Linux there is no fence around a folder with a link in it that leads to what has to stay closed. */
  copied: string[];
  /** Names below `own` with which the agent works in its chats: the rest, such as its keys, stays closed to it as it is to all others. */
  open: string[];
  /** Keeps the sign-in in a file there and out of the keychain of the computer, which knows only one. */
  set: Record<string, string>;
}

/** The agent has a word of its own for where it lives: the account is that folder, and `HOME` stays the person's. */
interface FolderKind {
  /** That word, such as `CODEX_HOME`. */
  variable: string;
  /** Below `HOME`, where the variable is not set. */
  usual: string;
  /** Names in it that are the person's for every account, as links, also where they are not there yet. One without an ending is a folder. */
  shared: string[];
  /** The same, each as a copy. */
  copied: string[];
  /** Names below the folder which the agent's own chats may read, such as pictures it made. */
  open: string[];
  /**
   * What the agent needs besides: what is set beside `variable`, and more names that are shared as long as they are there. `own`: the person's own folder; `folder`: that of
   * the account. Both by name, for one in the place of the other would share the wrong one.
   */
  also(at: { own: string; folder: string }, given: NodeJS.ProcessEnv): { set: Record<string, string>; shared?: string[] };
}
type Kind = HomeKind | FolderKind;

const kinds = new Map<string, Kind>(Object.entries<Kind>({
  // Tried with agy 1.6.7, which has no word for it: https://antigravity.google/docs/cli
  antigravity: {
    own: '.gemini',
    // Its settings, and that the person has been welcomed: else its own program asks for a colour first, and a chat beside it waits for good.
    shared: [...['AGENTS.md', 'GEMINI.md', 'agents', 'config.json', 'hooks.json', 'mcp_config.json', 'plugins', 'rules', 'skills'].map((name) => `config/${name}`), 'antigravity-cli/settings.json', 'antigravity-cli/cache/onboarding.json'],
    copied: ['GEMINI.md', 'AGENTS.md'],
    open: ['antigravity-cli/brain', 'antigravity-cli/builtin', 'antigravity-cli/media_cas', 'antigravity-cli/plugin_cli_shims'],
    set: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
  },
  // Tried with claude 2.1.358, which writes through a link: https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts
  claude: {
    variable: 'CLAUDE_CONFIG_DIR', usual: '.claude', copied: [],
    shared: ['settings.json', 'CLAUDE.md', 'keybindings.json', 'skills', 'agents', 'commands', 'rules', 'hooks', 'output-styles', 'workflows', 'themes'],
    open: ['projects', 'plans', 'tasks', 'agent-memory', 'image-cache', 'paste-cache', 'uploads'],
    also: furnish,
  },
  // Tried with Codex 0.180, which writes through a link: https://developers.openai.com/codex/config-advanced
  codex: {
    variable: 'CODEX_HOME', usual: '.codex', copied: [],
    shared: ['config.toml', 'hooks.json', 'AGENTS.md', 'AGENTS.override.md', 'rules', 'skills', 'agents', 'prompts', 'themes', 'pets'],
    // What its commands read there. Its skills lie with the person, and Codex names them by that place.
    open: ['generated_images', 'attachments', 'visualizations', 'hook_outputs', 'shell_snapshots', 'memories', 'plugins/cache', '.tmp/plugins'],
    also: alsoIn,
  },
}));

/** Without the rights of an administrator Windows makes no links. The scripted agent of the tests has them as the real one does. */
const kindOf = (agent: string): Kind | FolderKind | undefined => (process.platform === 'win32' ? undefined : kinds.get(agent === 'scripted' && process.env.CINDERTRACK_TEST_ADAPTERS === '1' ? 'antigravity' : agent));
export const hasAccounts = (agent: string): boolean => kindOf(agent) !== undefined;

/** The folders in that of an account which its own chats may read, from there. */
export function openOf(agent: string): string[] {
  const kind = kindOf(agent)!;
  return 'variable' in kind ? kind.open : kind.open.map((name) => `${kind.own}/${name}`);
}

/** With another account `HOME` is the folder of that one. This stays the home of the person: where their own files end and a project begins, and what `~` means in a command. */
const ofPerson = 'CINDERTRACK_PERSONS_HOME';
export const personsHome = (environment: NodeJS.ProcessEnv): string => environment[ofPerson] ?? environment.HOME ?? homedir();

/** Fills the folder of an account with what is the person's, and gives what a program is started with to use it. Done at each start: what they have added since is there too. */
export function accountIn(agent: string, folder: string, given: NodeJS.ProcessEnv): Record<string, string> {
  const kind = kindOf(agent)!;
  if ('variable' in kind) return folderIn(kind, folder, given);
  const { own, shared, copied, set } = kind;
  const home = given.HOME ?? homedir();
  mkdirSync(path.join(folder, own), { recursive: true, mode: 0o700 });
  mirror(home, folder, [own, '.zshenv', '.for-bash', 'Library']);
  // On a Mac the keychain of the person is found below `HOME`: whatever this agent does there, it cannot reach their other sign-in.
  if (isFolder(path.join(home, 'Library'))) mirror(path.join(home, 'Library'), path.join(folder, 'Library'), ['Keychains']);
  for (const name of shared) link(path.join(home, own, name), path.join(folder, own, name));
  // shortcut: what is written into one of them there is gone at the next start, until an agent is found that does so.
  for (const name of copied) copy(path.join(home, own, name), path.join(folder, own, name));

  // Only the agent is to live here. Its commands get the person's own home back: there they find their keychain, and what they write lies where it is looked for.
  const bash = path.join(folder, '.for-bash');
  const next = { HOME: folder, ZDOTDIR: folder, BASH_ENV: bash, [ofPerson]: home, ...set };
  const back = Object.keys(next).map((name) => (name === 'HOME' ? `export HOME=${quoted(home)}` : given[name] === undefined ? `unset ${name}` : `export ${name}=${quoted(given[name])}`)).join('\n');
  const file = (goesOn: string) => `# Written by CinderTrack at each start of this agent.\n${back}\nif [ -f ${goesOn} ]; then . ${goesOn}; fi\n`;
  put(path.join(folder, '.zshenv'), file('"${ZDOTDIR:-$HOME}/.zshenv"'));
  put(bash, file('"${BASH_ENV:-/dev/null/none}"'));
  return next;
}

function folderIn({ variable, usual, shared, copied, also }: FolderKind, folder: string, given: NodeJS.ProcessEnv): Record<string, string> {
  const own = given[variable] || path.join(given.HOME ?? homedir(), usual);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const more = also({ own, folder }, given);
  const lead = (name: string, how: typeof link) => {
    const [from, to] = [path.join(own, name), path.join(folder, name)];
    // The person's own folder may be another one by now.
    if (lstatSync(to, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(to) !== from) rmSync(to);
    how(from, to);
  };
  for (const name of shared) {
    // What the person does not have yet is made through the link, and so for all accounts: a file by whoever writes it, a folder here, for none can be made through a link.
    const made = path.join(own, path.extname(name) ? '' : name);
    if (!lstatSync(made, { throwIfNoEntry: false })) mkdirSync(made, { recursive: true, mode: 0o700 });
    lead(name, linkTo);
  }
  for (const name of more.shared ?? []) lead(name, link);
  for (const name of copied) copy(path.join(own, name), path.join(folder, name));
  return { [variable]: folder, ...more.set };
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
const isFolder = (place: string): boolean => statSync(place, { throwIfNoEntry: false })?.isDirectory() === true;
/** Where it leads; null: nowhere, round in a circle, or to where nobody may look. One such link in a home folder is no reason to start nothing. */
function realOf(place: string): string | null {
  try {
    return realpathSync(place);
  } catch {
    return null;
  }
}

/** What is there already stays, whatever it is; a link to what is gone goes. */
function link(from: string, to: string): void {
  if (realOf(from) === null) return rmLost(to);
  linkTo(from, to);
}

function linkTo(from: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  try {
    symlinkSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

function mirror(from: string, to: string, without: string[]): void {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const here = realpathSync(to) + path.sep;
  for (const name of readdirSync(from)) {
    const place = path.join(from, name);
    // The folder may lie below the home folder itself: a link to what holds it would lead round in a circle.
    if (without.some((one) => one.toLowerCase() === name.toLowerCase()) || here.startsWith(`${realOf(place)}${path.sep}`)) continue;
    link(place, path.join(to, name));
  }
  for (const one of readdirSync(to, { withFileTypes: true })) if (one.isSymbolicLink()) rmLost(path.join(to, one.name));
}

function rmLost(place: string): void {
  if (lstatSync(place, { throwIfNoEntry: false })?.isSymbolicLink() && realOf(place) === null) rmSync(place, { force: true });
}

function copy(from: string, to: string): void {
  let text;
  try {
    text = readFileSync(from, 'utf8');
  } catch {
    return rmSync(to, { force: true });
  }
  put(to, text);
}
