import { spawn } from 'node:child_process';
import os from 'node:os';
import { z } from 'zod';

import type { ModelChoice, PlanSaid } from '../../contract.ts';
import { endWithAllBelow } from '../../processes.ts';
import { trouble } from '../profile.ts';
import { lookFor } from '../programs.ts';
import { hideKeys } from '../wire.ts';
import { copilotLimits, hasNoMonth } from './copilot-usage.ts';

/**
 * What Copilot tells of the account and its models, which it does not over ACP, or not without a session: its program is started as the server that its maker's own SDK speaks with
 * (https://github.com/github/copilot-sdk), asked, and ended. That costs nothing, and the sign-in stays with the program.
 */

export const label = 'GitHub Copilot';
export const signIn = 'copilot login';

const longest = 15_000;

type Request = (method: string) => Promise<unknown>;

/** Null: the program is not here. */
async function askServer<T>(environment: NodeJS.ProcessEnv, work: (request: Request) => Promise<T>): Promise<T | null> {
  const program = lookFor('copilot', environment);
  if (!program) return null;
  const child = spawn(program, ['--headless', '--stdio', '--no-auto-update'], { env: environment, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map<number, PromiseWithResolvers<unknown>>();
  const broken = Promise.withResolvers<never>();
  // Nobody may be waiting when it ends.
  broken.promise.catch(() => {});
  // Something it started may hold the pipe open for ever, so its end is that of the program alone.
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()).once('error', () => resolve()));
  const timer = setTimeout(() => broken.reject(new Error('No answer in time')), longest);
  child.once('error', () => broken.reject(new Error('copilot could not be started')));
  child.once('exit', (code) => broken.reject(new Error(`copilot ended with ${code}`)));
  child.stdin.on('error', () => { /* Its end says so. */ });

  // Each message has a head with its length in bytes, as language servers write them.
  let heard = Buffer.alloc(0);
  child.stdout.on('data', (part: Buffer) => {
    heard = Buffer.concat([heard, part]);
    for (let end; (end = heard.indexOf('\r\n\r\n')) >= 0;) {
      const from = end + 4;
      const length = Number(/^Content-Length: *(\d+)/im.exec(heard.toString('latin1', 0, end))?.[1]);
      if (!Number.isSafeInteger(length)) return broken.reject(new Error('copilot answered with something unknown'));
      if (heard.length < from + length) return;
      const text = heard.toString('utf8', from, from + length);
      heard = heard.subarray(from + length);
      hear(text);
    }
  });
  const AnswerSchema = z.object({ id: z.number(), result: z.unknown().optional(), error: z.object({ message: z.string() }).optional() });
  const hear = (text: string) => {
    let message: unknown;
    try { message = JSON.parse(text); } catch { return; }
    // What it tells or asks by itself has no answer in it.
    const { data } = AnswerSchema.safeParse(message);
    if (!data || (data.result === undefined && !data.error)) return;
    if (data.error) waiting.get(data.id)?.reject(new Error(hideKeys(data.error.message)));
    else waiting.get(data.id)?.resolve(data.result);
    waiting.delete(data.id);
  };
  let last = 0;
  const request: Request = (method) => {
    const answer = Promise.withResolvers<unknown>();
    const id = ++last;
    waiting.set(id, answer);
    const text = JSON.stringify({ jsonrpc: '2.0', id, method, params: {} });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
    return Promise.race([answer.promise, broken.promise]);
  };
  try {
    return await work(request);
  } finally {
    clearTimeout(timer);
    // It goes by itself in less than a second, and then leaves none of its locks behind.
    child.stdin.end();
    const patience = setTimeout(() => void endWithAllBelow(child), 3_000);
    await gone;
    clearTimeout(patience);
    child.stdout.destroy();
  }
}

const AccountSchema = z.object({ authInfo: z.object({ login: z.string().nullish(), copilotUser: z.object({ copilot_plan: z.string().nullish(), access_type_sku: z.string().nullish() }).nullish() }).nullish() });
const QuotaSchema = z.object({ quotaSnapshots: z.record(z.string(), z.unknown()), meters: z.unknown().optional() });

/** Other words are not names a person has seen. Who has it for nothing is an "individual" too. Only Copilot Free was seen here. */
const plans = new Map([['individual', 'Copilot Pro'], ['individual_pro', 'Copilot Pro+'], ['business', 'Copilot Business'], ['enterprise', 'Copilot Enterprise']]);
const planOf = ({ copilot_plan: plan, access_type_sku: kind }: { copilot_plan?: string | null; access_type_sku?: string | null }): string | undefined =>
  (kind === 'free_limited_copilot' ? 'Copilot Free' : kind?.startsWith('free') ? undefined : plans.get(plan ?? ''));

const accountOf = async (request: Request) => AccountSchema.parse(await request('account.getCurrentAuth')).authInfo ?? null;

/** Nobody signed in: there is no plan. */
export async function readCopilot(environment: NodeJS.ProcessEnv): Promise<PlanSaid> {
  const said = await askServer(environment, async (request) => {
    const account = await accountOf(request);
    if (!account) return null;
    const quota = QuotaSchema.parse(await request('account.getQuota'));
    return { limits: copilotLimits(quota), plan: planOf(account.copilotUser ?? {}), ...(hasNoMonth(quota.quotaSnapshots) && { noMonth: true as const }) };
  });
  return said ?? { limits: [] };
}

/** With a provider of the person's own it works without an account, so that none is no lack then: nobody knows. */
export async function copilotAccount(environment: NodeJS.ProcessEnv): Promise<{ how: boolean | null; who: string | null }> {
  const account = await askServer(environment, accountOf).catch(() => undefined);
  if (account === undefined) return { how: null, who: null };
  return { how: account !== null || (environment.COPILOT_PROVIDER_BASE_URL ? null : false), who: account?.login ?? null };
}

const ModelsSchema = z.object({
  models: z.array(z.object({
    id: z.string(), name: z.string().nullish(), supportedReasoningEfforts: z.array(z.string()).nullish(), defaultReasoningEffort: z.string().nullish(),
    capabilities: z.object({ limits: z.object({ max_context_window_tokens: z.number().nullish() }).nullish() }).nullish(),
    policy: z.object({ state: z.string().nullish() }).nullish(),
    billing: z.object({ multiplier: z.number().nullish(), tokenPrices: z.object({ inputPrice: z.number().nullish(), outputPrice: z.number().nullish() }).nullish() }).nullish(),
    provider: z.object({ kind: z.string().nullish(), label: z.string().nullish() }).nullish(),
  })),
});
type Listed = z.infer<typeof ModelsSchema>['models'][number];

/** By tokens, or how many times a request counts for who still pays by the request. "auto" has neither, and takes what is cheap. */
const priceOf = ({ billing }: Listed) => (billing?.tokenPrices ? (billing.tokenPrices.inputPrice ?? 0) + (billing.tokenPrices.outputPrice ?? 0) : (billing?.multiplier ?? 0));

/** Asked here, for over ACP it takes a session, and each leaves a folder behind. Only "auto" was seen: Copilot Free has no other. */
export async function copilotModels(environment: NodeJS.ProcessEnv): Promise<ModelChoice[]> {
  const models = await askServer(environment, async (request) => {
    const isIn = (await accountOf(request)) !== null;
    const { COPILOT_PROVIDER_BASE_URL: address, COPILOT_MODEL: own } = environment;
    if (!isIn && address && own) return [{ id: own }] as Listed[];
    const answer = await request('models.list').catch((error: Error) => { throw isIn ? error : trouble('signed-out', `${label} is not signed in. Run \`${signIn}\`. It says: ${error.message}`); });
    return ModelsSchema.parse(answer).models;
  });
  if (!models) throw trouble('not-installed', `${label} is not installed.`);
  const mayUse = models.filter(({ policy }) => policy?.state !== 'disabled');
  const byPrice = mayUse.toSorted((one, other) => priceOf(one) - priceOf(other));
  return mayUse.map((model): ModelChoice => ({
    id: model.id, label: model.name || model.id, efforts: model.supportedReasoningEfforts ?? [], defaultEffort: model.defaultReasoningEffort ?? null, fast: false,
    context: model.capabilities?.limits?.max_context_window_tokens ?? null, rank: byPrice.indexOf(model),
    ...(model.provider?.label && model.provider.kind !== 'copilot' && { maker: model.provider.label }),
  }));
}
