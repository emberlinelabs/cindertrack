import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';

/**
 * Codex with another account of the person (`../accounts.ts`), tried with 0.180. Their `config.toml` is the same file for all, and a few lines of it would lead one account to what
 * belongs to another. It is asked before the code of Codex is loaded, so it imports nothing of that.
 */

/** Where the person's own Codex lives. It stands only in the environment of another account. */
const ofPerson = 'CINDERTRACK_PERSONS_CODEX';
/** These count more than the sign-in of an account, so all accounts would be one. `OPENAI_API_KEY` does not, and the person's own programs may need it. */
const tokens = ['CODEX_ACCESS_TOKEN', 'CODEX_API_KEY'];
/** Plugins that come with a sign-in. Codex deletes there what the one of now has not. */
const ofSignIn = /^workspace-|-remote$/;

const namesIn = (folder: string): string[] => {
  try {
    return readdirSync(folder).filter((name) => !name.startsWith('.'));
  } catch {
    return [];
  }
};

/** What else of the person's folder is for every account, and what is set beside `CODEX_HOME`. */
export function alsoIn({ own, folder }: { own: string; folder: string }, given: NodeJS.ProcessEnv): { shared: string[]; set: Record<string, string> } {
  // Codex would make it in the account, and what is set there would stay there.
  mkdirSync(own, { recursive: true, mode: 0o700 });
  closeSync(openSync(path.join(own, 'config.toml'), 'a', 0o600));
  const cache = path.join(folder, 'plugins/cache');
  // Links to what the person has taken away since.
  for (const name of namesIn(cache)) if (!existsSync(path.join(cache, name))) rmSync(path.join(cache, name), { force: true });
  return {
    shared: [
      '.tmp/marketplaces',
      ...namesIn(own).filter((name) => name.endsWith('.config.toml')),
      ...namesIn(path.join(own, 'plugins/cache')).filter((name) => !ofSignIn.test(name)).map((name) => `plugins/cache/${name}`),
    ],
    set: { [ofPerson]: own, ...Object.fromEntries(tokens.filter((name) => given[name]).map((name) => [name, ''])) },
  };
}

/** The person's own sign-ins at OpenAI and at tool servers, which a chat with another account has no business with. None for their own. */
export const closedFor = (environment: NodeJS.ProcessEnv): string[] => {
  const own = environment[ofPerson];
  return own ? ['auth.json', '.credentials.json', 'secrets'].map((name) => path.join(own, name)) : [];
};

const word = (name: string, value: string) => ['-c', `${name}=${JSON.stringify(value)}`];

/** What a command line of Codex says for another account, over the person's own settings. Nothing for their own. */
export function wordsFor(environment: NodeJS.ProcessEnv): string[] {
  const { CODEX_HOME: folder, [ofPerson]: own } = environment;
  if (!folder || !own) return [];
  return [
    // An account is a sign-in at OpenAI. With another provider its key would pay for all of them.
    ...word('model_provider', 'openai'),
    // In the keychain a sign-in at a tool server has the name of the server alone.
    ...word('mcp_oauth_credentials_store', 'file'),
    // The person may have moved their databases to one place, which would then be that of all.
    ...word('sqlite_home', folder), ...word('log_dir', path.join(folder, 'log')),
  ];
}

const realOf = (folder: string) => {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
};

/**
 * Codex trusts a hook at the place of its file, which is another one here though the file is the same: unasked it would leave the hook out without a word. So what the person has said of
 * it holds here too; the hash in it keeps one that has changed from running.
 * shortcut: only as Codex itself writes it, a table for each, until somebody has it otherwise.
 */
export function trustFor(environment: NodeJS.ProcessEnv): string[] {
  const { CODEX_HOME: folder, [ofPerson]: own } = environment;
  if (!folder || !own) return [];
  let text;
  try {
    text = readFileSync(path.join(own, 'config.toml'), 'utf8');
  } catch {
    return [];
  }
  const states: string[] = [];
  for (const [, name, body] of text.matchAll(/^\[hooks\.state\.("(?:[^"\\\n]|\\.)*")\][^\n]*\n((?:(?!\s*\[)[^\n]*(?:\n|$))*)/gm)) {
    let key: string;
    try {
      key = JSON.parse(name!);
    } catch {
      continue;
    }
    const file = [own, realOf(own)].flatMap((one) => ['hooks.json', 'config.toml'].map((its) => [path.join(one, its), its] as const)).find(([one]) => key.startsWith(`${one}:`));
    const said = body!.split('\n').filter((line) => /^\s*(enabled\s*=\s*(true|false)|trusted(_content)?_hash\s*=\s*"[\w:/.-]+")\s*$/.test(line)).map((line) => line.trim());
    if (file && said.length > 0) states.push(`${JSON.stringify(path.join(realOf(folder), file[1]) + key.slice(file[0].length))}={${said.join()}}`);
  }
  return states.length > 0 ? ['-c', `hooks.state={${states.join()}}`] : [];
}
