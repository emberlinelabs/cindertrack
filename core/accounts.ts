import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import { accountIn, hasAccounts, openOf } from '../adapters/accounts.ts';
import type { Adapter } from '../adapters/contract.ts';
import { AccountWishSchema, ownAccount, payerOf, type Account } from '../protocol/accounts.ts';
import { AgentOptionsSchema, type AgentOptions } from '../protocol/commands.ts';
import { newId } from '../protocol/ids.ts';
import type { Topic } from '../protocol/wire.ts';
import { startName } from './agents.ts';
import { refuse } from './chats/refuse.ts';
import { check, type Route } from './http.ts';
import { Refusal } from './refusal.ts';
import type { Store } from './store/open.ts';

/**
 * Several accounts of one person with the same agent. Only the person chooses among them: for all chats, for a project, for one that begins. A chat keeps its own to the end, for
 * its session lies there. None changes by itself when a plan is used up, and nothing here is told to an agent: their makers forbid to use the limits of several as one.
 */
const KeptSchema = z.object({ own: z.string().nullable(), more: z.array(z.object({ id: z.string(), name: z.string() })) });
type Kept = z.infer<typeof KeptSchema>;
const nameOfRow = (agent: string) => `accounts:${agent}`;
/** In the data folder. Agents have no business there (`closed.ts`). */
export const accountsFolder = 'accounts';
const most = 10;

export interface AccountsPorts {
  store: Store;
  /** The folder with our own data. */
  home: string;
  news(...topics: Topic[]): void;
  /** Ends the process of a chat that rests. */
  endRunner(chatId: string): Promise<unknown>;
  /** Has an agent sign one of its accounts out, where that does not lie in its folder alone. Made ready while the account is known, and called when nothing runs with it any more. */
  signOutOf(agent: string, account: string): () => Promise<void>;
  /** Asks an agent anew how it stands. */
  lookAgain(agent: string): void;
}

export type Accounts = ReturnType<typeof accountsOn>;

export function accountsOn({ store, home, news, endRunner, signOutOf, lookAgain }: AccountsPorts) {
  /** What each said of itself, by payer. It is asked again after a start. */
  const said = new Map<string, Pick<Account, 'signedIn' | 'account'>>();
  /** Agents whose others were asked since this core began. */
  const asked = new Set<string>();

  function kept(agent: string): Kept {
    const read = KeptSchema.safeParse(store.settings.get('all', nameOfRow(agent)));
    return read.success && hasAccounts(agent) ? read.data : { own: null, more: [] };
  }
  function keep(agent: string, next: Kept): void {
    store.settings.set('all', nameOfRow(agent), next.more.length > 0 || next.own !== null ? next : null);
    news('agents', 'plan');
  }
  const folderOf = (agent: string, account: string) => path.join(home, accountsFolder, agent, account);
  const isThere = (agent: string, account: string) => account === ownAccount || kept(agent).more.some(({ id }) => id === account);

  /** What the person has set for new chats, for a project or for `all`. */
  const chosen = (agent: string, scope: string) => AgentOptionsSchema.pick({ account: true }).safeParse(store.settings.get(scope, startName(agent))).data?.account;

  /** With which account a new chat begins. Undefined: there is only one, so there is nothing to say. `wished`: chosen for this chat. */
  function forNew(agent: string, projectId: string, wished?: string): string | undefined {
    if (wished !== undefined && !isThere(agent, wished)) refuse('cannot', 'This account is not there any more. Choose another one.');
    if (kept(agent).more.length === 0) return undefined;
    return wished ?? [chosen(agent, projectId), chosen(agent, 'all')].find((one) => one !== undefined && isThere(agent, one)) ?? ownAccount;
  }

  const insistOnKind = (agent: string) => { if (!hasAccounts(agent)) throw new Refusal(404, 'cannot', 'This agent has one account only.'); };
  function insistOn(agent: string, account: string): void {
    insistOnKind(agent);
    if (!isThere(agent, account)) throw new Refusal(404, 'not-found', 'There is no such account.');
  }
  function insistOnName(agent: string, name: string, id: string | null): void {
    const { own, more } = kept(agent);
    if ([{ id: ownAccount, name: own }, ...more].some((one) => one.id !== id && one.name?.toLowerCase() === name.toLowerCase())) throw new Refusal(409, 'exists', `There is an account "${name}" already.`);
  }

  async function remove(agent: string, account: string): Promise<void> {
    insistOn(agent, account);
    if (account === ownAccount) throw new Refusal(409, 'cannot', 'This is your own sign-in on this computer. Sign the agent out instead.');
    const chats = store.chats.withAccount(agent, account);
    if (chats.some(({ isBusy }) => isBusy)) throw new Refusal(409, 'busy', 'A chat with this account is at work. Stop it first, or wait for its end.');
    const { own, more } = kept(agent);
    const folder = folderOf(agent, account);
    // Without a folder nobody has signed in yet, and to ask for its environment would make one.
    const signOut = existsSync(folder) ? signOutOf(agent, account) : null;
    // First nobody can begin with it any more, then its processes end, for they would write their sign-in there once more.
    keep(agent, { own, more: more.filter(({ id }) => id !== account) });
    said.delete(payerOf(agent, account));
    // One that does not end keeps no sign-in here.
    await Promise.allSettled(chats.map(({ id }) => endRunner(id)));
    // The account goes all the same: without its folder nobody finds what may be left.
    await signOut?.().catch((error) => console.error(`The agent ${agent} could not sign out an account that was removed:`, error));
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }

  const routes: Route[] = [
    {
      method: 'POST', path: '/api/agents/:id/accounts', for: 'device',
      run({ params, body }) {
        const agent = params.id!;
        insistOnKind(agent);
        const { name } = check(AccountWishSchema, body);
        insistOnName(agent, name, null);
        const { own, more } = kept(agent);
        if (more.length >= most) throw new Refusal(409, 'too-many', `There are ${most} accounts already. Remove one first.`);
        const id = newId();
        keep(agent, { own, more: [...more, { id, name }] });
        return { body: { id } };
      },
    },
    {
      method: 'POST', path: '/api/agents/:id/accounts/:account', for: 'device',
      run({ params, body }) {
        const [agent, account] = [params.id!, params.account!];
        insistOn(agent, account);
        const { name } = check(AccountWishSchema, body);
        insistOnName(agent, name, account);
        const { own, more } = kept(agent);
        keep(agent, account === ownAccount ? { own: name, more } : { own, more: more.map((one) => (one.id === account ? { id: account, name } : one)) });
        return {};
      },
    },
    {
      method: 'DELETE', path: '/api/agents/:id/accounts/:account', for: 'device',
      async run({ params }) {
        await remove(params.id!, params.account!);
        lookAgain(params.id!);
        return {};
      },
    },
  ];

  return {
    routes,
    forNew,
    /** The options of a chat that begins, with the account it takes. */
    settled(agent: string, projectId: string, { account, ...options }: AgentOptions): AgentOptions {
      const its = forNew(agent, projectId, account);
      return { ...options, ...(its !== undefined && { account: its }) };
    },
    /** Beside the person's own. */
    others: (agent: string): Kept['more'] => kept(agent).more,
    /** How the first one is called, where there are others. */
    ownName: (agent: string): string | null => kept(agent).own,
    /** For the person, their own first; undefined: this agent can have one only. */
    told(agent: string, own: Pick<Account, 'signedIn' | 'account'>): Account[] | undefined {
      if (!hasAccounts(agent)) return undefined;
      const { own: name, more } = kept(agent);
      return [{ id: ownAccount, name, ...own }, ...more.map((one): Account => ({ ...one, ...(said.get(payerOf(agent, one.id)) ?? { signedIn: null, account: null }) }))];
    },
    /** There are others, and nobody has asked them since this core began. */
    isUnheard: (agent: string): boolean => !asked.has(agent) && kept(agent).more.length > 0,
    /** Asks each of the others how it stands. One that does not answer stays as it was. */
    async look(adapter: Pick<Adapter, 'id' | 'find'>, given: NodeJS.ProcessEnv): Promise<void> {
      asked.add(adapter.id);
      await Promise.all(kept(adapter.id).more.map(async ({ id }) => {
        const { signedIn, account = null } = await adapter.find({ ...given, ...accountIn(adapter.id, folderOf(adapter.id, id), given) });
        const payer = payerOf(adapter.id, id);
        if (!isThere(adapter.id, id) || isDeepStrictEqual(said.get(payer), { signedIn, account })) return;
        said.set(payer, { signedIn, account });
        news('agents', 'plan');
      }));
    },
    /** What a program is started with to use this account; nothing for the person's own. */
    environmentOf(agent: string, account: string | undefined, given: NodeJS.ProcessEnv): Record<string, string> {
      if (account === undefined || account === ownAccount) return {};
      if (!isThere(agent, account)) refuse('cannot', 'The account of this chat was removed, so its agent cannot go on here. Begin a new chat.');
      return accountIn(agent, folderOf(agent, account), given);
    },
    /** Where the folder of an account is, and what in it its own chats may read, from the data folder; null for the person's own. */
    placeOf: (agent: string, account: string | undefined): { folder: string; open: string[] } | null =>
      account === undefined || account === ownAccount ? null : { folder: folderOf(agent, account), open: openOf(agent).map((name) => `${accountsFolder}/${agent}/${account}/${name}`) },
  };
}
