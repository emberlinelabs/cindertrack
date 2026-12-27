import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { IdentityWishSchema, type Identity } from '../../protocol/identity.ts';
import { within, type Room } from '../files/places.ts';
import { Refusal } from '../refusal.ts';
import { accountIn, accountName, hasAccounts } from './account.ts';
import { forgetRequests } from './requests.ts';
import type { GitWays } from './routes.ts';
import { git, inTurn, line, minute, run, RunError } from './run.ts';

/** Those `gh` is signed in with, as it lists them for people: the form for programs is newer than many a `gh`. */
async function accountsOf(folder: string): Promise<Pick<Identity, 'gh' | 'accounts'>> {
  if (!hasAccounts()) return { gh: 'none', accounts: [] };
  try {
    // Not stopped soon, for the reason in `account.ts`.
    const { out, said } = await run('gh', ['auth', 'status'], folder, { ok: [0, 1], time: 5 * minute, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } as Record<string, string> });
    const found = [...`${out}\n${said}`.matchAll(/Logged in to (\S+) account (\S+)[^\n]*\n\s*- Active account: (true|false)/g)];
    const accounts = new Map(found.map(([, host, login, active]) => [`${host}/${login}`, active === 'true']));
    return { gh: accounts.size > 0 ? 'there' : 'signed-out', accounts: [...accounts].map(([id, active]) => ({ id, active })) };
  } catch (error) {
    return { gh: error instanceof RunError && error.why === 'no-program' ? 'none' : 'signed-out', accounts: [] };
  }
}

export async function identityOf(top: string): Promise<Identity> {
  const ask = async (...words: string[]) => line(await git(top, ['config', ...words], { ok: [0, 1] }));
  const [name, email, ownName, ownEmail, account, accounts] = await Promise.all([
    ask('--get', 'user.name'), ask('--get', 'user.email'), ask('--local', '--get', 'user.name'), ask('--local', '--get', 'user.email'), accountIn(top), accountsOf(top),
  ]);
  return { name, email, own: { name: ownName !== '', email: ownEmail !== '' }, account, ...accounts };
}

/** Who a project's commits are by, and which account of `gh` works in it. Both stand in the repository's own settings of Git. */
export const identityRoutes = ({ get, post, bodyOf }: GitWays) => [
  get('identity', ({ spot }) => identityOf(spot.top)),
  post('identity', async (place) => {
    const { top } = place.spot;
    const { name, email, account } = bodyOf(IdentityWishSchema, place);
    // An invited person has accounts of their own, and a folder of the owner that both work in keeps the owner's name.
    if (!hasAccounts() && (account !== undefined || within(realpathSync(homedir()) as Room, realpathSync(top)) === null)) throw new Refusal(403, 'not-yours', 'This belongs to whoever let you in here.');
    await inTurn(top, async (write) => {
      for (const [key, value] of [['user.name', name], ['user.email', email], [accountName, account]] as const) {
        if (value === undefined) continue;
        if (value) await write(top, ['config', '--local', key, value]);
        else await write(top, ['config', '--local', '--unset-all', key], { ok: [0, 5] });
      }
    });
    if (account !== undefined) forgetRequests();
    return identityOf(top);
  }),
];
