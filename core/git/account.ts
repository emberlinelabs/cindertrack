import { spawnSync } from 'node:child_process';
import { noToken } from '../../protocol/identity.ts';
import { foreign, minute, run } from './run.ts';
import { trueGit } from './true-git.ts';

/**
 * Which account of `gh` works in a repository. It stands in the repository's own settings of Git, so all its worktrees have it and nothing of it is
 * ever pushed. The token stays with `gh`: it is asked for when something is started there, and kept in memory for a while.
 */
export const accountName = 'cindertrack.ghAccount';
// Not `minute`: that file reads this one first.
const keptFor = 600_000;
const form = /^([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w-]*)$/;
const tokens = new Map<string, { at: number; token: string }>();
let isOff = false;
/** In the core of an invited person: the accounts of `gh` are the owner's, also where the owner has chosen one for a folder both work in. */
export const withoutAccounts = (): void => void (isOff = true);
export const hasAccounts = (): boolean => !isOff;

export const isAccount = (text: string): boolean => form.test(text);
const asks = ['config', '--get', accountName];
const ownEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !foreign.test(name))) as Record<string, string>;
const fresh = (account: string) => {
  const known = tokens.get(account);
  return known && Date.now() - known.at < keptFor ? known.token : null;
};
const words = (account: string) => {
  const [, host, login] = form.exec(account)!;
  return ['auth', 'token', '--hostname', host!, '--user', login!];
};
function keep(account: string, said: string): string | null {
  const token = /^\S{8,}$/.exec(said.trim())?.[0] ?? null;
  if (token) tokens.set(account, { at: Date.now(), token });
  return token;
}
/** Where `gh` has no token for it, one that opens nothing: never what is not meant, the account that `gh` would take by itself. */
function envWith(account: string, token: string | null): Record<string, string> {
  const host = account.split('/')[0]!;
  return { [host === 'github.com' || host.endsWith('.ghe.com') ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN']: token ?? noToken };
}

/** The account chosen for this repository, as `host/login`; null: the one that is active in `gh`. */
export async function accountIn(folder: string): Promise<string | null> {
  if (isOff) return null;
  const said = await run(trueGit(), asks, folder, { ok: [0, 1, 128], env: ownEnv() }).then(({ out }) => String(out).trim(), () => '');
  return isAccount(said) ? said : null;
}

/** What makes `gh`, and Git where it signs in through `gh`, work with that account. Empty where none was chosen. */
export async function accountEnv(folder: string): Promise<Record<string, string>> {
  const account = await accountIn(folder);
  if (!account) return {};
  // `gh` may get itself a new token meanwhile, and stopped in the middle of that it would lose the sign-in.
  const token = fresh(account) ?? (await run('gh', words(account), folder, { env: ownEnv(), time: 30 * minute }).then(({ out }) => keep(account, String(out)), () => null));
  return envWith(account, token);
}

/** The same at once, for what is being started: an agent or a terminal. A token that runs out is left to the way above. */
export function accountEnvNow(folder: string | undefined): Record<string, string> {
  if (folder === undefined || isOff) return {};
  const ask = (program: string, args: string[]) => {
    const { status, stdout } = spawnSync(program, args, { cwd: folder, env: ownEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return status === 0 ? stdout.trim() : '';
  };
  const account = ask(trueGit(), asks);
  if (!isAccount(account)) return {};
  // The second is for a `gh` that never renews a token and does not know the word.
  return envWith(account, fresh(account) ?? keep(account, ask('gh', [...words(account), '--no-refresh']) || ask('gh', words(account))));
}
