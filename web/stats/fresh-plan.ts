import { useEffect } from 'react';

import { PlanSchema, type Plan } from '../../protocol/services.ts';
import { useClock } from '../list/clock.ts';
import { useAnswer } from '../live/answers.ts';
import { ago } from '../words/words.ts';

const minute = 60_000;
/** From then on a number says how old it is. */
const isOldAfter = 10 * minute;

/** "3 hours ago" for the last word on these meters, once that has to be said. */
export function ageOf(meters: { at: number }[], now: number): string | null {
  const at = Math.max(...meters.map((meter) => meter.at));
  return now - at >= isOldAfter ? ago(at, now) : null;
}

/** When a week of a plan ends that counts everything, so that a week of ours can be the same. Null: nobody says. */
export const resetOf = (agents: Plan['agents']): number | null => agents.map(({ meters }) => meters.find(({ span, only }) => span === 'week' && !only)?.resetsAt).find((at) => at != null) ?? null;

const newestOf = (plan: Plan, adapter: string) => Math.max(0, ...(plan.agents.find((one) => one.adapter === adapter)?.meters.map(({ at }) => at) ?? []));
/** The core asks a provider when it is asked itself and what it has is older than five minutes (`core/plan.ts`); until it knows which agents there are, none. */
const mayBeNewer = (plan: Plan, now: number) => !plan.asked?.length || plan.asked.some(({ adapter, on }) => on && now - newestOf(plan, adapter) >= 5 * minute);

/** What the providers say of their plans, as long as somebody looks never much older than it has to be. */
export function useFreshPlan(): { value: Plan | null; error: Error | null; again(): void } {
  const answer = useAnswer(PlanSchema, '/api/plan');
  const { value, again } = answer;
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const isDue = value !== null && mayBeNewer(value, now);
  useEffect(() => {
    if (isDue && document.visibilityState === 'visible') again();
    // Once a minute, not with each answer.
  }, [now]);
  return answer;
}
