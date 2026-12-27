import type { Limit, PlanSaid } from '../contract.ts';
import { limitOf, whenOf } from '../limits.ts';
import { isFields } from './acts.ts';
import { ask } from './models.ts';

/** Asks Claude's own program, as its `/usage` does. The SDK calls this an experiment: when it is gone, or answers otherwise, what the last turn said stays. */
export async function readLimits(given: NodeJS.ProcessEnv): Promise<PlanSaid> {
  const answer: unknown = await ask(given, undefined, async (asked) => {
    const usage = asked.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET as typeof asked.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET | undefined;
    return usage?.call(asked, { skipBehaviors: true });
  });
  return { limits: limitsIn(answer), plan: planIn(answer) };
}

const plans: Record<string, string> = { pro: 'Claude Pro', max: 'Claude Max', team: 'Claude Team', enterprise: 'Claude Enterprise' };
export const planIn = (answer: unknown): string | undefined => (isFields(answer) ? plans[String(answer.subscription_type)] : undefined);

/** Empty: a key pays, or there is nothing of it here. */
export function limitsIn(answer: unknown): Limit[] {
  const said = isFields(answer) && isFields(answer.rate_limits) ? answer.rate_limits : {};
  const read = (id: string, window: unknown): Limit[] => {
    if (!isFields(window) || typeof window.utilization !== 'number') return [];
    // The exact one may stand just under 100 for one that is used up, so that is told by the other.
    const exact = typeof window.utilization_precise === 'number' && window.utilization < 100 ? window.utilization_precise : window.utilization;
    return limitOf(id, exact / 100, whenOf(window.resets_at));
  };
  const windows = Object.entries(said).flatMap(([id, window]) => (/^(?:five_hour|seven_day(?:_(?!oauth)\w+)?)$/.test(id) ? read(id, window) : []));
  const models = (Array.isArray(said.model_scoped) ? said.model_scoped : []).flatMap((one: unknown) => (isFields(one) && typeof one.display_name === 'string' ? read(`seven_day_${one.display_name.toLowerCase().replace(/\W+/g, '_')}`, one) : []));
  return [...windows, ...models.filter(({ id }) => !windows.some((one) => one.id === id))];
}
