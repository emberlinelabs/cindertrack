import { mkdirSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
    shared: ['GEMINI.md', 'AGENTS.md', ...['AGENTS.md', 'GEMINI.md', 'agents', 'config.json', 'hooks.json', 'mcp_config.json', 'plugins', 'rules', 'skills'].map((name) => `config/${name}`), 'antigravity-cli/settings.json', 'antigravity-cli/cache/onboarding.json'],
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
  const { own, shared, set } = kindOf(agent)!;
  const home = given.HOME ?? homedir();
  const real = realpathSync(home);
  mkdirSync(path.join(folder, own), { recursive: true, mode: 0o700 });
  // The folder may lie below the home folder itself: a link to what holds it would lead round in a circle.
  const [above] = path.relative(real, realpathSync(folder)).split(path.sep);
  mirror(home, folder, [own, '.zshenv', 'Library', above!]);
  // On a Mac the keychain of the person is found below `HOME`: whatever this agent does there, it cannot reach their other sign-in.
  if (isFolder(path.join(home, 'Library'))) mirror(path.join(home, 'Library'), path.join(folder, 'Library'), ['Keychains']);
  for (const name of shared) link(path.join(home, own, name), path.join(folder, own, name));

  // Only the agent is to live here. Its commands get the person's own home back: there they find their keychain, and what they write lies where it is looked for.
  const bash = path.join(folder, '.for-bash');
  const next = { HOME: folder, ZDOTDIR: folder, BASH_ENV: bash, [ofPerson]: home, ...set };
  const back = Object.keys(next).map((name) => (name === 'HOME' ? `export HOME=${quoted(home)}` : given[name] === undefined ? `unset ${name}` : `export ${name}=${quoted(given[name])}`)).join('\n');
  const file = (goesOn: string) => `# Written by CinderTrack at each start of an agent with this account.\n${back}\nif [ -f ${goesOn} ]; then . ${goesOn}; fi\n`;
  writeFileSync(path.join(folder, '.zshenv'), file('"${ZDOTDIR:-$HOME}/.zshenv"'), { mode: 0o600 });
  writeFileSync(bash, file('"${BASH_ENV:-/dev/null/none}"'), { mode: 0o600 });
  return next;
}

const isFolder = (place: string): boolean => statSync(place, { throwIfNoEntry: false })?.isDirectory() === true;
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** What is there already stays, whatever it is; a link to what is gone goes. */
function link(from: string, to: string): void {
  if (!statSync(from, { throwIfNoEntry: false })) return rmLost(to);
  mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  try {
    symlinkSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

function mirror(from: string, to: string, without: string[]): void {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(from)) if (!without.includes(name)) link(path.join(from, name), path.join(to, name));
  for (const one of readdirSync(to, { withFileTypes: true })) if (one.isSymbolicLink()) rmLost(path.join(to, one.name));
}

function rmLost(place: string): void {
  // `stat` follows the link: nothing there, and yet a name, is a link that leads nowhere.
  if (!statSync(place, { throwIfNoEntry: false })) rmSync(place, { force: true });
}
