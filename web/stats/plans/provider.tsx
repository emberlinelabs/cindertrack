import { useDeferredValue, useState } from 'react';
import { PlanHistorySchema } from '../../../protocol/plan-history.ts';
import { StatsSchema } from '../../../protocol/stats.ts';
import { useKept } from '../../frame/kept.ts';
import { useNames } from '../../goals/names.ts';
import { useClock } from '../../list/clock.ts';
import { payerIn, type AgentPlan } from '../../list/plans.ts';
import { useAsked } from '../../live/use-asked.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Fold } from '../../parts/fold.tsx';
import { Notice } from '../../parts/notice.tsx';
import { duration, facts, short, t, upperFirst } from '../../words/words.ts';
import { ByWhat, type Query } from '../board/by-what.tsx';
import { partOf, tokensOf } from '../numbers.ts';
import { nameOf, periodOf } from '../periods.ts';
import { useSame } from '../use-same.ts';
import { History, spanOf, type View } from './history.tsx';
import { creditsIn, exact, Meters } from './meters.tsx';
import { measureOf, type Measure } from './models.ts';
import './plans.css';

const minute = 60_000;
/** A smaller difference comes from the meter, which moves in whole percents. */
const least = 0.02;

/** A plan without a meter for all of it is pools, each for a kind of models. */
function poolsOf({ meters }: AgentPlan): string[] {
  const long = meters.filter(({ span }) => span !== null);
  return long.some(({ only }) => only === null) ? [] : [...new Set(long.map(({ only }) => only!))];
}

/** How long the plan of one provider lasts: what it says now, how it went, and what used the period that is looked at. */
export function OfProvider({ agent, asked }: { agent: AgentPlan; asked: Parameters<typeof Meters>[0]['asked'] }) {
  const { adapter, label } = agent;
  const payer = payerIn(agent);
  const now = useClock((time) => Math.floor(time / minute)) * minute;
  const nameOfModel = useNames();
  const [view, setView] = useKept<View>(`plan view ${adapter}`, 'week');
  const pools = poolsOf(agent);
  const [chosen, setPool] = useKept<string | null>(`plan pool ${adapter}`, null);
  const pool = pools.find((name) => name === chosen) ?? pools[0] ?? null;
  /** By its end, so that it stays the same one when another begins. Null: the one that runs. */
  const [ofPeriod, setPeriod] = useState<number | null>(null);
  // Another number, or another day: the rest of it does not change with each minute.
  const stamp = Math.max(...agent.meters.map(({ at }) => at));
  const { value: history, error, again } = useAsked(PlanHistorySchema, `/api/stats/plan?${new URLSearchParams({ adapter: payer })}`, stamp);

  const its = history?.meters.filter(({ only, periods }) => only === pool && periods.length > 0) ?? [];
  const main = its.find(({ span }) => span === view) ?? its.find(({ span }) => span === 'week') ?? its[0];
  const which = Math.max(0, main?.periods.findIndex(({ to }) => to === ofPeriod) ?? 0);
  const measure = main && measureOf(main, (model) => nameOfModel({ adapter, model }));
  const lastDays = periodOf({ unit: 'month', back: 0 }, now, null);
  const period = main?.periods[which];
  const isRunning = !period || period.to > now;
  const query: Query = main && period ? { adapter: payer, meter: main.id, begins: String(period.from) } : { adapter, ...lastDays };
  const when = !period ? nameOf({ unit: 'month', back: 0 }, lastDays)
    : facts(t(which === 0 && isRunning ? (main!.span === 'week' ? 'stats.thisWeek' : 'stats.plan.month') : main!.span === 'week' ? 'stats.week' : 'stats.plan.monthOne'), spanOf(period));
  return (
    <div className="plans">
      {pools.length > 1 && <Choice name={t('stats.plan.pool')} value={pool!} options={pools.map((name) => ({ value: name, label: upperFirst(name) }))} onChange={(next) => { setPeriod(null); setPool(next); }} />}
      <div className="plan-cards">
        <Meters agent={agent} asked={asked} pool={pool} now={now} />
        {history ? <History label={label} history={history} pool={pool} main={main} measure={measure} which={which} onWhich={(at) => setPeriod(at === 0 ? null : main!.periods[at]!.to)} now={now} view={view} onView={(next) => { setPeriod(null); setView(next); }} />
          : error ? <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice>
          : <div className="plan-card"><p className="stats-note">{t('stats.loading')}</p></div>}
      </div>
      {/* The days are not told apart by account: without a period of its plan it would show what all of them used. */}
      {history && (agent.who === undefined || period) && <UsedIn key={pool} label={label} query={query} stamp={isRunning ? now : 0} when={when} hasOthers={(main?.periods.length ?? 0) > 1} />}
      {history && <How measure={measure} isHours={view === 'hour'} reckoned={creditsIn(asked)} />}
    </div>
  );
}

/** What used that period, and how much of what the provider says is in it. */
function UsedIn({ label, query, stamp, when, hasOthers }: { label: string; query: Query; stamp: number; when: string; hasOthers: boolean }) {
  const [typed, setTyped] = useState('');
  const find = useDeferredValue(typed.trim());
  // The beginning of a period nobody has used yet moves with the time: that is no other one.
  const { value, error, again } = useSame(when, useAsked(StatsSchema, `/api/stats?${new URLSearchParams({ ...query, ...(find && { find }) })}`, stamp));
  if (!value) return error ? <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice> : <p className="stats-note">{t('stats.loading')}</p>;
  if (value.total.turns === 0) return <p className="stats-note">{t('stats.none', { when })}</p>;
  const { total, meters: [meter] } = value;
  return (
    <ByWhat stats={value} query={query} stamp={stamp} typed={typed} onType={setTyped} when={<p><output>{when}</output>{hasOthers && <small>{t('stats.plan.another')}</small>}</p>}>
      {meter && meter.said - meter.reckoned >= least && <p className="stats-note">{t('stats.plan.fromHere', { said: exact(meter.said), agent: label, here: partOf(meter.reckoned) })}</p>}
      {total.share === null && total.byKey?.turns !== total.turns && <p className="stats-note">{t('stats.plan.counted', { agent: label, tokens: short(tokensOf(total)), time: duration(total.time) })}</p>}
    </ByWhat>
  );
}

/** What of all this the provider says, what was counted, and what is only reckoned. */
function How({ measure, isHours, reckoned }: { measure: Measure | undefined; isHours: boolean; reckoned: ReturnType<typeof creditsIn> }) {
  const [isOpen, setOpen] = useKept('stats how', false);
  return (
    <div className="how-counted">
      <Fold name={t('stats.plan.how')} open={isOpen} onOpen={setOpen}>
        <p>{reckoned ? t('settings.limits.creditsUsed', { used: reckoned.used }) : t('stats.plan.howMeters')}{measure && !isHours && ` ${t('stats.plan.howLine')}`}</p>
        <p>{t('stats.howText')}</p>
        {measure && !measure.isPriced && <p>{t('stats.plan.howCount')}</p>}
        {measure && measure.missing > 0 && <p>{t('stats.plan.howMissing', { tokens: short(measure.missing) })}</p>}
      </Fold>
    </div>
  );
}
