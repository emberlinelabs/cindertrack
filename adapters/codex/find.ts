import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';

import { lookFor } from '../acp/programs.ts';
import type { Found, ModelChoice } from '../contract.ts';
import { heardOnce } from '../heard-once.ts';
import { modelsOf } from './models.ts';
import type { Rpc } from './rpc.ts';
import { askServer, codexIn, install, installAlone } from './server.ts';

const AccountSchema = z.object({ account: z.object({ type: z.string(), email: z.string().nullish() }).nullish(), requiresOpenaiAuth: z.boolean() });

/** `auth.json` proves nothing: the person's configuration may name another provider, which needs no sign-in at OpenAI. */
export async function accountOf(rpc: Rpc): Promise<{ signedIn: boolean; account: string | null; isOpenai: boolean }> {
  const { account, requiresOpenaiAuth } = AccountSchema.parse(await rpc.request('account/read', {}));
  return { signedIn: !requiresOpenaiAuth || Boolean(account), account: account?.email ?? null, isOpenai: requiresOpenaiAuth };
}

const told = heardOnce<ModelChoice[]>();
export const models = (environment: NodeJS.ProcessEnv): Promise<ModelChoice[]> => told.take(environment) ?? askServer(environment, modelsOf);

export async function find(environment: NodeJS.ProcessEnv, isBrief = false): Promise<Found> {
  const path = codexIn(environment);
  if (!path) return { installed: false, version: null, path: null, signedIn: null, toDo: { command: lookFor('npm', environment) ? install : installAlone } };
  const version = await promisify(execFile)(path, ['--version'], { env: environment, timeout: 10_000 }).then(({ stdout }) => /\d+\.\d+\S*/.exec(stdout)?.[0] ?? null, () => null);
  if (isBrief) return { installed: true, version, path, signedIn: null, toDo: null };
  const who = Promise.withResolvers<{ signedIn: boolean | null; account: string | null }>();
  const models = askServer(environment, async (rpc) => {
    who.resolve(await accountOf(rpc));
    return modelsOf(rpc);
  });
  told.leave(environment, models);
  models.catch(() => who.resolve({ signedIn: null, account: null }));
  const { signedIn, account } = await who.promise;
  return { installed: true, version, path, signedIn, account, toDo: signedIn === false ? { command: 'codex login' } : null };
}
