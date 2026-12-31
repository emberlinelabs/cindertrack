import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * Several sign-ins of one person with the same agent, where its maker has no word for that: each has a `HOME` of its own, in which only what belongs to the sign-in is its own.
 * It is asked before the code of an agent is loaded, so it stands here and not with the agent. `Abilities.accounts` says the same to everybody else.
 */
interface Kind {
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

const kinds = new Map<string, Kind>(Object.entries({
  // Tried with agy 1.6.7, which has no word for it: https://antigravity.google/docs/cli
  antigravity: {
    own: '.gemini',
    // Its settings, and that the person has been welcomed: else its own program asks for a colour first, and a chat beside it waits for good.
    shared: [...['AGENTS.md', 'GEMINI.md', 'agents', 'config.json', 'hooks.json', 'mcp_config.json', 'plugins', 'rules', 'skills'].map((name) => `config/${name}`), 'antigravity-cli/settings.json', 'antigravity-cli/cache/onboarding.json'],
    copied: ['GEMINI.md', 'AGENTS.md'],
    open: ['antigravity-cli/brain', 'antigravity-cli/builtin', 'antigravity-cli/media_cas', 'antigravity-cli/plugin_cli_shims'],
    set: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
  },
}));

/** Without the rights of an administrator Windows makes no links. The scripted agent of the tests has them as the real one does. */
const kindOf = (agent: string): Kind | undefined => (process.platform === 'win32' ? undefined : kinds.get(agent === 'scripted' && process.env.CINDERTRACK_TEST_ADAPTERS === '1' ? 'antigravity' : agent));
export const hasAccounts = (agent: string): boolean => kindOf(agent) !== undefined;

/** The folders in that of an account which its own chats may read, from there. */
export function openOf(agent: string): string[] {
  const { own, open } = kindOf(agent)!;
  return open.map((name) => `${own}/${name}`);
}

/** With another account `HOME` is the folder of that one. This stays the home of the person: where their own files end and a project begins, and what `~` means in a command. */
const ofPerson = 'CINDERTRACK_PERSONS_HOME';
export const personsHome = (environment: NodeJS.ProcessEnv): string => environment[ofPerson] ?? environment.HOME ?? homedir();

/** Fills the folder of an account with what is the person's, and gives what a program is started with to use it. Done at each start: what they have added since is there too. */
export function accountIn(agent: string, folder: string, given: NodeJS.ProcessEnv): Record<string, string> {
  const { own, shared, copied, set } = kindOf(agent)!;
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

/** In one step, for a chat that began before may be reading it; and in the place of a link, never through it. */
function put(place: string, text: string): void {
  if (lstatSync(place, { throwIfNoEntry: false })?.isFile() && readFileSync(place, 'utf8') === text) return;
  const next = `${place}.${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, place);
}
