import { z } from 'zod';

import type { Limit } from '../../contract.ts';
import { limitOf, whenOf } from '../../limits.ts';
import { fieldsOf, type Aside, type Fields } from '../profile.ts';

const SnapshotSchema = z.object({
  remainingPercentage: z.number(), resetDate: z.string().nullish(), entitlementRequests: z.number().nullish(),
  hasQuota: z.boolean().nullish(), isUnlimitedEntitlement: z.boolean().nullish(), overageAllowedWithExhaustedQuota: z.boolean().nullish(),
});
const MeterSchema = z.object({ id: z.string(), percentRemaining: z.number(), resetsAt: z.string().nullish(), unlimited: z.boolean().nullish(), windowDuration: z.string(), windowDisplayName: z.string().nullish() });

/** A length of time as its maker's SDK writes it, and the name our meters have for it. */
const spans: Record<string, string> = { PT5H: '5h', P1D: '1d', P1W: '7d', P7D: '7d' };

/**
 * The month out of `quotaSnapshots`, and what is shorter out of `meters`, which versions after 1.0.129 have by the SDK's own types. Seen with Copilot Free alone, which
 * has only a month; 1.0.129 may name the others `session` and `weekly`, and how long a session is nobody says.
 */
export function copilotLimits({ quotaSnapshots, meters }: Fields): Limit[] {
  const snapshots = fieldsOf(quotaSnapshots);
  const meter = (name: string, id: string): Limit[] => {
    const { data } = SnapshotSchema.safeParse(snapshots[name]);
    if (!data || data.isUnlimitedEntitlement || data.hasQuota === false || data.entitlementRequests === 0 || data.entitlementRequests === -1) return [];
    // At its end it may go on, and cost more.
    return limitOf(id, (100 - data.remainingPercentage) / 100, whenOf(data.resetDate)).map((limit) => ({ ...limit, blocked: limit.blocked && !data.overageAllowedWithExhaustedQuota }));
  };
  const shorter = (Array.isArray(meters) ? meters : []).flatMap((one) => {
    const { data } = MeterSchema.safeParse(one);
    if (!data || data.unlimited || data.windowDuration === 'P1M') return [];
    return limitOf(spans[data.windowDuration] ?? data.windowDisplayName ?? data.id, (100 - data.percentRemaining) / 100, whenOf(data.resetsAt));
  });
  // The credits of the month; Copilot Free has its own under `chat`, which is without end for who pays. What an editor completes is no matter of ours.
  const month = meter('premium_interactions', '30d');
  return [...(shorter.length > 0 ? shorter : [...meter('session', 'session'), ...meter('weekly', '7d')]), ...(month.length > 0 ? month : meter('chat', '30d'))];
}

/** The month of who pays has no limit: an enterprise without a budget for each person. Seen in samples of its own program alone. */
export const hasNoMonth = (quotaSnapshots: unknown): boolean => {
  const { isUnlimitedEntitlement, entitlementRequests } = fieldsOf(fieldsOf(quotaSnapshots).premium_interactions);
  return isUnlimitedEntitlement === true || entitlementRequests === -1;
};

const count = z.number().nullish().transform((value) => value ?? 0);
const CallSchema = z.object({
  model: z.string().optional(), inputTokens: count, cacheReadTokens: count, cacheWriteTokens: count, outputTokens: count, cacheTtlSeconds: z.number().nullish(), isByok: z.boolean().nullish(),
  aiCreditsStatus: z.string().nullish(), copilotUsage: z.object({ totalNanoAiu: z.number().nullish() }).nullish(),
});

/** What one costs in US dollars. */
export const credit = 0.01;
/** A credit is a cent, and it counts them in billionths. */
const dollarsOf = (nanoCredits: number) => nanoCredits / 1e11;

/** What one request to a model used, as it tells it in its event `assistant.usage`. `isAside`: a subagent made it. */
export function usageIn(event: Fields, isAside: boolean): Aside[] {
  const { data } = CallSchema.safeParse(event);
  if (!data) return [];
  const { model, inputTokens, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWritten, outputTokens: output, cacheTtlSeconds, isByok, aiCreditsStatus, copilotUsage } = data;
  const credits = copilotUsage?.totalNanoAiu;
  const limits = copilotLimits({ quotaSnapshots: event.quotaSnapshots, meters: fieldsOf(event.quota).meters });
  return [
    {
      type: 'used', ...(model !== undefined && { model }), ...(isAside && { aside: true as const }),
      // What came out of the cache or went into it is part of the input there, and the thoughts are part of the output.
      input: Math.max(0, inputTokens - cacheRead - cacheWritten), cacheRead, cacheWritten, output,
      ...(isByok && { byKey: true }),
      ...(typeof credits === 'number' && !isByok && (aiCreditsStatus ?? 'complete') === 'complete' && { price: dollarsOf(credits) }),
      ...(cacheTtlSeconds && !isAside && { cacheMs: cacheTtlSeconds * 1000 }),
    },
    ...(limits.length > 0 ? [{ type: 'limits' as const, limits }] : []),
  ];
}
