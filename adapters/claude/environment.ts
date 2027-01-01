import { keysApartOf } from '../reserved.ts';
import { heldFor, isAccount, isContested } from './account.ts';

/** What a session of an agent leaves to the programs it starts. With these a new `claude` takes itself for a part of that session. */
const ofAnotherSession = [
  'CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SESSION_ACCESS_TOKEN', 'CLAUDE_CODE_SESSION_IDENTITY_TOKEN',
  'CLAUDE_CODE_SESSIONS_OAUTH_TOKEN', 'CLAUDE_SESSION_INGRESS_TOKEN_FILE', 'CLAUDE_CODE_REMOTE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_OWNER', 'CLAUDE_PROJECT_UUID', 'CLAUDE_CODE_USER_DELEGATED_SESSION',
];
const { word, keys } = keysApartOf('claude')!;

/** A key beats the subscription without a word, and every request is billed. So only a person who said so pays with one. */
export const paysWithKey = (given: NodeJS.ProcessEnv): boolean => given[word] === '1';

/** The longest answer while a key pays. Without it a model may write 128,000 tokens in one, and that much would have to be kept free for each. */
export const longestAnswer = 32_000;
/**
 * What a run by key begins with: no other way to sign in, and the cache of five minutes, whose price is the one we reckon with. The key is not in
 * it: every command Claude runs could read it there, and Claude's own way to keep it from them changes which commands it asks for.
 * Claude may refuse to go on by key with what was said on the plan; the person has agreed to just that.
 */
export function withoutSignIn(given: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [word]: _, CLAUDE_CODE_OAUTH_TOKEN: __, ...rest } = given;
  return { ...rest, FORCE_PROMPT_CACHING_5M: '1', CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(longestAnswer), CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' };
}
/** The command by which Claude gets the key. It stands in the list of processes, the key does not. */
export const helperFor = (keyFile: string): string => (process.platform === 'win32' ? `type "${keyFile}"` : `cat '${keyFile.replaceAll("'", `'\\''`)}'`);

/** The environment for every start of `claude`, also the short ones that only ask for something. */
export function environmentFor(given: NodeJS.ProcessEnv): Record<string, string> {
  const environment = Object.fromEntries(Object.entries(given).filter((entry): entry is [string, string] => entry[1] !== undefined));
  if (environment.CLAUDECODE) delete environment.CLAUDE_CODE_ENTRYPOINT;
  for (const name of ofAnotherSession) delete environment[name];
  if (!paysWithKey(given)) for (const name of keys) delete environment[name];
  // As in the terminal, a helper that takes minutes moves behind the turn.
  return { CLAUDE_AUTO_BACKGROUND_TASKS: '1', ...environment, CLAUDE_AGENT_SDK_CLIENT_APP: 'cindertrack', CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' };
}

/** Where Claude has to get to. Null: through a proxy or at another provider, and a straight look from here would say nothing of that. */
export function addressOf(environment: Record<string, string | undefined>): URL | null {
  const isElsewhere = Object.entries(environment).some(([name, value]) => value && /^(?:(?:https?|all)_proxy|CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY))$/i.test(name));
  return isElsewhere ? null : URL.parse(environment.ANTHROPIC_BASE_URL || 'https://api.anthropic.com');
}

/** Claude's own settings can bring the same keys in; nothing but an empty value in a stronger place takes them out. */
export const withoutKeys = (given: NodeJS.ProcessEnv): Record<string, string> =>
  paysWithKey(given) ? {} : Object.fromEntries(keys.map((name) => [name, '']));

/** Who pays, as it stands in the settings of every start. With one of several accounts nothing of the shared settings may sign in or pay in its place, but a key the person has said may. `more`: variables beside. */
export const payingAs = (given: NodeJS.ProcessEnv, more: Record<string, string> = {}): { env: Record<string, string>; apiKeyHelper?: string } => ({
  ...(isAccount(given) && !paysWithKey(given) && { apiKeyHelper: '' }),
  env: { ...more, ...withoutKeys(given), ...heldFor(given) },
});
/** The same for a command of its program, before its own words. */
export const wordsFor = (given: NodeJS.ProcessEnv): string[] => (isAccount(given) ? ['--settings', JSON.stringify(payingAs(given))] : []);
/** For the person to see, so only as long as it has to be. */
export const signInFor = (given: NodeJS.ProcessEnv): string =>
  `claude ${isAccount(given) && isContested(given, keys) ? `--settings '${JSON.stringify(payingAs(given)).replaceAll("'", `'\\''`)}' ` : ''}auth login`;
