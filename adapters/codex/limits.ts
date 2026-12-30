import { z } from 'zod';

import type { PlanSaid } from '../contract.ts';
import { limitOf, whenOf } from '../limits.ts';
import { metersIn, SpendSchema, WindowSchema } from './events.ts';
import type { Rpc } from './rpc.ts';

const SnapshotSchema = z.object({ limitId: z.string().nullish(), primary: WindowSchema, secondary: WindowSchema, individualLimit: SpendSchema, spendControlReached: z.boolean().nullish(), planType: z.string().nullish() });
const AnswerSchema = z.object({ rateLimits: SnapshotSchema, rateLimitsByLimitId: z.record(z.string(), SnapshotSchema).nullish() });

/** The other types it knows are not names a person has seen. */
const plans: Record<string, string> = { free: 'ChatGPT Free', go: 'ChatGPT Go', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro', team: 'ChatGPT Team', business: 'ChatGPT Business', enterprise: 'ChatGPT Enterprise', edu: 'ChatGPT Edu' };

/** As `events.ts` names them in a turn, so that both speak of the same meters. */
export async function limitsOf(rpc: Rpc): Promise<PlanSaid> {
  const { rateLimits, rateLimitsByLimitId } = AnswerSchema.parse(await rpc.request('account/rateLimits/read', undefined));
  const all = Object.entries(rateLimitsByLimitId ?? {}).map(([id, one]) => ({ ...one, limitId: one.limitId ?? id }));
  const limits = (all.length > 0 ? all : [rateLimits]).flatMap((one) => [...metersIn(one)].flatMap(({ id, share, resetsAt, blocked }) => limitOf(id, share, whenOf(resetsAt)).map((limit) => ({ ...limit, blocked: blocked ?? false }))));
  return { limits, plan: plans[rateLimits.planType ?? ''] };
}
