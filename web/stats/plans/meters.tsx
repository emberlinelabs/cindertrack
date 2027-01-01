import { RotateCw } from 'lucide-react';
import { PlanSchema, type Plan } from '../../../protocol/services.ts';
import { heardOf, isNearEnd, type AgentPlan, type Meter } from '../../list/plans.ts';
import { clockOf } from '../../list/times.ts';
import { putAnswer } from '../../live/answers.ts';
import { ask } from '../../live/ask.ts';
import { Button } from '../../parts/button.tsx';
import { facts, number, share, t, until, upperFirst } from '../../words/words.ts';

/** The core asks no provider again before that (`core/plan.ts`). */
const freshFor = 5 * 60_000;
/** Tenths, where the provider tells them. */
export const exact = (value: number) => share(Math.round(value * 1000) / 1000);

const spans = { '5h': 'stats.plan.now', day: 'stats.today', week: 'stats.thisWeek', month: 'stats.plan.month' } as const;
/** "This week, all models". `hasParts`: there are meters of single models beside it, so it has to say that it counts all. */
export function nameOfMeter({ span, only, id }: Pick<Meter, 'span' | 'only' | 'id'>, hasParts: boolean, pool: string | null): string {
  if (span === null) return upperFirst(only ?? id);
  const time = t(spans[span]);
  if (only !== null && only !== pool) return facts(time, upperFirst(only));
  return hasParts && only === null ? facts(time, t('stats.plan.allModels')) : time;
}

/** What the chats here used of the credits the person named, where the month is reckoned from that; null: the provider says it itself. */
export function creditsIn(asked: NonNullable<Plan['asked']>[number] | undefined): { used: string; credits: string } | null {
  const { month, used } = asked?.credits ?? {};
  return month ? { used: number(Math.round(used! * 10) / 10), credits: number(month) } : null;
}

/** What the provider says now. `pool`: of a plan that is all pools, the one that is looked at. */
export function Meters({ agent, asked, pool, now }: { agent: AgentPlan; asked: NonNullable<Plan['asked']>[number] | undefined; pool: string | null; now: number }) {
  const heard = heardOf(agent, now).filter(({ only }) => pool === null || only === pool).toSorted((a, b) => (a.span === b.span ? Number(a.only !== null) - Number(b.only !== null) : 0));
  const readAt = Math.max(...agent.meters.map(({ at }) => at));
  const mayAsk = readAt + freshFor <= now;
  const reckoned = creditsIn(asked);
  // Switching it on, which it is, also ends the rest after a refusal.
  const again = async () => putAnswer('/api/plan', await ask(PlanSchema, `/api/plan/${agent.adapter}`, { method: 'POST', body: { on: true } }));
  return (
    <div className="plan-card plan-now">
      <header>
        <h2>{t('stats.plan.name')}</h2>
        {agent.plan && <bdi>{agent.plan}</bdi>}
      </header>
      <p>{reckoned ? t('stats.plan.reckoned', reckoned) : t('stats.plan.whose', { agent: agent.label })}</p>
      <div className="plan-read">
        <span>{t('stats.plan.readAt', { time: clockOf(readAt, now) })}</span>
        {asked?.on && <Button kind="bare" icon={RotateCw} off={!mayAsk} hint={mayAsk ? t('stats.plan.readAnew') : t('stats.plan.readLater', { time: clockOf(readAt + freshFor, now) })} onPress={again} />}
      </div>
      {asked?.on && asked.trouble && <p>{t('settings.limits.failed', { why: asked.trouble })}</p>}
      {heard.length === 0 ? <p>{t('list.plan.silent', { agent: agent.label, time: clockOf(readAt, now) })}</p> : (
        <ul>
          {heard.map((meter) => (
            <li key={meter.id} data-near-end={isNearEnd(meter) || undefined}>
              <span>{nameOfMeter(meter, heard.some(({ only, span }) => only !== null && span === meter.span), pool)}</span>
              <b>{exact(meter.share)}</b>
              <svg aria-hidden="true">{meter.share > 0 && <rect width={`${Math.max(1.5, meter.share * 100)}%`} height="100%" rx="4" />}</svg>
              {meter.blocked && <small>{t('list.plan.full')}</small>}
              {meter.resetsAt !== null && meter.resetsAt > now && <small>{t('stats.plan.resets', { time: clockOf(meter.resetsAt, now), wait: until(meter.resetsAt, now) })}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
