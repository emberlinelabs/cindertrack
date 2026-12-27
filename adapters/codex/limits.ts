import { z } from 'zod';

import type { PlanSaid } from '../contract.ts';
import { limitOf, whenOf } from '../limits.ts';
import { windowName } from './events.ts';
import type { Rpc } from './rpc.ts';

const WindowSchema = z.object({ usedPercent: z.number(), windowDurationMins: z.number().nullish(), resetsAt: z.number().nullish() }).nullish();
const SnapshotSchema = z.object({ limitId: z.string().nullish(), primary: WindowSchema, secondary: WindowSchema, planType: z.string().nullish() });
const AnswerSchema = z.object({ rateLimits: SnapshotSchema, rateLimitsByLimitId: z.record(z.string(), SnapshotSchema).nullish() });

/** The other types it knows are not names a person has seen. */
const plans: Record<string, string> = { free: 'ChatGPT Free', go: 'ChatGPT Go', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro', team: 'ChatGPT Team', business: 'ChatGPT Business', enterprise: 'ChatGPT Enterprise', edu: 'ChatGPT Edu' };

/** As `events.ts` names them in a turn, so that both speak of the same meters. */
export async function limitsOf(rpc: Rpc): Promise<PlanSaid> {
  const { rateLimits, rateLimitsByLimitId } = AnswerSchema.parse(await rpc.request('account/rateLimits/read', undefined));
  const all = Object.entries(rateLimitsByLimitId ?? {}).map(([id, one]) => ({ ...one, limitId: one.limitId ?? id }));
  const limits = (all.length > 0 ? all : [rateLimits]).flatMap(({ limitId, primary, secondary }) => [primary, secondary].flatMap((window) =>
    window?.windowDurationMins ? limitOf((limitId && limitId !== 'codex' ? `${limitId}:` : '') + windowName(window.windowDurationMins), window.usedPercent / 100, whenOf(window.resetsAt)) : []));
  return { limits, plan: plans[rateLimits.planType ?? ''] };
}
