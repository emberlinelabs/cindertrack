import { useState } from 'react';
import type { Period, PlanHistory } from '../../../protocol/plan-history.ts';
import { isNearEnd } from '../../list/plans.ts';
import { clockOf } from '../../list/times.ts';
import { Choice } from '../../parts/choice.tsx';
import { dated, duration, facts, languageNow, t, upperFirst, withMore } from '../../words/words.ts';
import { exact, nameOfMeter } from './meters.tsx';
import { columnsOf, type Measure, type Part } from './models.ts';
import { endOf, Plot, pointAt, roundUp, stepsOf } from './plot.tsx';

type Meter = PlanHistory['meters'][number];
export type View = 'hour' | Meter['span'];

const hour = 3_600_000;
const day = 24 * hour;
/** So many columns have room for words under each. */
const fewDays = 10;
/** With its sign, on the side where the language has it. */
const change = (value: number) => new Intl.NumberFormat(languageNow(), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(value);
/** Under its column: in tenths, and in whole percents where that is narrow. */
const Change = ({ by }: { by: number }) => <b><i>{change(by)}</i><i>{change(Math.round(by * 100) / 100)}</i></b>;
const others =(part: Part) => part.name || t('stats.plan.others');
export const spanOf = ({ from, to }: Period) => new Intl.DateTimeFormat(languageNow(), { day: 'numeric', month: 'short' }).formatRange(from, to);

/** How the meters went, a period over the ones before it, and what was spent meanwhile. */
export function History({ label, history, pool, main, measure, which, onWhich, now, view, onView }: {
  label: string; history: PlanHistory; pool: string | null; /** The meter whose periods are shown, and which of them. */ main: Meter | undefined; measure: Measure | undefined; which: number; onWhich: (which: number) => void;
  now: number; view: View; onView: (view: View) => void;
}) {
  const span = main?.span;
  const spans = (['week', 'month'] as const).filter((one) => history.meters.some((meter) => meter.span === one && meter.only === pool && meter.periods.length > 0));
  const windows = history.windows.find(({ only }) => only === pool)?.last ?? [];
  const isHours = view === 'hour';
  const period = main?.periods[which];
  const parts = pool === null ? history.meters.filter((one) => one.span === span && one.only !== null) : [];
  return (
    <div className="plan-card plan-history">
      <header>
        <div>
          <h2>{t(isHours ? 'stats.plan.hourName' : span === 'month' ? 'stats.plan.monthName' : 'stats.plan.weekName')}</h2>
          <p>{t(isHours ? 'stats.plan.hourAbout' : 'stats.plan.about')}</p>
        </div>
        {main && <Choice name={t('stats.plan.view')} value={isHours ? 'hour' : span!} options={[{ value: 'hour', label: t('stats.plan.hourly') }, ...spans.map((one) => ({ value: one, label: t(one === 'week' ? 'stats.plan.weekly' : 'stats.plan.monthly') }))]} onChange={onView} />}
      </header>
      {!main || !period || !measure ? <p className="stats-note">{t('stats.plan.none')}</p> : (
        <>
          {isHours ? <Hours key={`${main.id} ${which}`} lead={sumUp(main, period, label, now)} period={period} now={now} hue={null} />
            : <Days key={`${main.id} ${which}`} lead={sumUp(main, period, label, now)} meter={main} which={which} measure={measure} now={now} />}
          {parts.map((part) => {
            // Its periods begin with those of the meter for all; one that was not heard of then is not there.
            const its = part.periods.find(({ to }) => Math.abs(to - period.to) < day);
            return its && <OfModel key={`${part.id} ${which} ${isHours}`} meter={part} period={its} isHours={isHours} hue={measure.hueOf(part.only!)} now={now} />;
          })}
          <Periods meter={main} measure={measure} which={which} onWhich={onWhich} now={now} />
        </>
      )}
      {windows.length > 1 && <Windows windows={windows} now={now} />}
    </div>
  );
}

/** Where it leads, for the period that runs, or why nobody can say; what became of one that is over. */
function sumUp({ span, ahead, why }: Meter, period: Period, agent: string, now: number): string {
  if (period.to <= now) return withMore(spanOf(period), t('list.plan.used', { share: exact(period.share) }));
  if (why === 'full') return t('stats.blocked', { time: clockOf(period.to, now) });
  if (why === 'old') return t('stats.old', { agent, time: clockOf(period.points.at(-1)!.at, now) });
  // Its words are those of a week.
  if (why === 'early' && span === 'week') return t('stats.early', { time: clockOf(period.to, now) });
  if (!ahead) return upperFirst(t('list.plan.used', { share: exact(period.share) }));
  return ahead.share < 1 ? t('list.plan.pace', { share: exact(Math.round(ahead.share * 100) / 100) }) : t('stats.ends', { ends: clockOf(ahead.at, now), before: duration(period.to - ahead.at) });
}

/** "Fri 26 Dec, 03:00". */
const momentOf = (at: number) => dated(at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** "Day 3, Fri 26 Dec, 03:00". */
const nameOfDay = (period: Period, at: number) => facts(t('stats.plan.day', { number: at + 1 }), momentOf(period.from + at * day));

/** What is read of the curve of a period: a day of it, or where a pointer is on the curve itself, that point. */
function useRead({ points, from, to }: Period) {
  const [{ at, part }, setRead] = useState<{ at: number | null; part?: number }>({ at: null });
  return { at, onAt: (next: number | null, over?: number) => setRead({ at: next, part: over }), point: part === undefined ? undefined : pointAt(points, from + part * (to - from), from) };
}
const sayPoint = ({ at, share }: Period['points'][number]) => facts(momentOf(at), t('list.plan.used', { share: exact(share) }));

function Days({ lead, meter, which, measure, now }: { lead: string; meter: Meter; which: number; measure: Measure; now: number }) {
  const period = meter.periods[which]!;
  const { from, to, days, spent, setBack } = period;
  const { at, point, onAt } = useRead(period);
  const columns = columnsOf(period);
  const byDay = Array.from({ length: columns }, (_, on) => measure.partsOf(spent.filter((one) => one.day === on)));
  const sums = byDay.map((parts) => parts.reduce((sum, { value }) => sum + value, 0));
  const most = Math.max(...sums);
  const all = measure.partsOf(spent);
  const say = (on: number) => {
    const moved = days[on];
    return facts(nameOfDay(period, on), moved == null ? t('stats.plan.unheard') : change(moved), sums[on]! > 0 && measure.say(sums[on]!), ...(byDay[on]!.length > 1 ? byDay[on]!.map((part) => `${others(part)} ${measure.write(part.value)}`) : []));
  };
  return (
    <>
      <p className="plan-says">{at === null ? lead : point ? sayPoint(point) : say(at)}</p>
      <Plot
        name={withMore(nameOfMeter(meter, false, meter.only), lead)} top={{ share: 1, steps: 4 }} columns={columns} count={days.length} at={at} onAt={onAt} say={say}
        under={(
          <>
            <DayNames columns={columns} />
            {most > 0 && (
              <svg className="bars" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {byDay.map((parts, on) => <Stack key={on} parts={parts} x={((on + 0.06) * 100) / columns} width={88 / columns} most={most} />)}
              </svg>
            )}
            {columns <= fewDays && (
              <div className="under-days" aria-hidden="true">
                {sums.map((sum, on) => <p key={on}>{sum > 0 && <span>{measure.write(sum)}</span>}{days[on] != null && <Change by={days[on]!} />}</p>)}
              </div>
            )}
          </>
        )}
      >
        <line className="even" x1="0" y1="100" x2="100" y2="0" />
        {meter.periods.map((one, index) => index !== which && index > which && <path key={one.to} className="earlier" d={stepsOf(one.points, one.from, one.to)} />)}
        <path className="now" d={stepsOf(period.points, from, to)} />
        <path className="end" d={endOf(period.points, from, to)} />
        {point && <path className="end" d={endOf([point], from, to)} />}
      </Plot>
      {all.length > 0 && <ul className="plan-key">{all.map((part) => <li key={part.name}><i data-hue={part.hue ?? undefined} />{others(part)} <span>{measure.write(part.value)}</span></li>)}</ul>}
      {setBack.map((one) => <p key={one.at} className="stats-note">{t('stats.plan.setBack', { time: clockOf(one.at, now), from: exact(one.from), to: exact(one.to) })}</p>)}
    </>
  );
}

const gap = 2.5;
/** One bar out of its parts, the first at the foot; what would be too thin to see is still a line. */
function Stack({ parts, x, width, most }: { parts: Part[]; x: number; width: number; most: number }) {
  let y = 100;
  return parts.map(({ name, hue, value }, index) => {
    const height = Math.max(2, (value / most) * 100);
    y -= height;
    const space = index > 0 && height > 2 * gap ? gap : 0;
    return <rect key={name} data-hue={hue ?? undefined} x={x} width={width} y={Math.max(0, y)} height={height - space} />;
  });
}

function DayNames({ columns }: { columns: number }) {
  return (
    <div className="day-names" aria-hidden="true">
      {Array.from({ length: columns }, (_, on) => <span key={on}>{columns <= fewDays ? <><i>{t('stats.plan.day', { number: on + 1 })}</i><i>{on + 1}</i></> : (on + 1) % 5 === 0 || on === 0 ? on + 1 : ''}</span>)}
    </div>
  );
}

/** How far the meter rose in each hour. */
function Hours({ lead, period, now, hue }: { lead: string; period: Period; now: number; hue: number | null }) {
  const [at, setAt] = useState<number | null>(null);
  const columns = columnsOf(period);
  const count = Math.min(columns * 24, Math.ceil((Math.min(now, period.to) - period.from) / hour));
  const rose = new Map(period.hours.map((one) => [one.hour, one.share]));
  const top = roundUp(Math.max(0, ...rose.values()));
  const say = (which: number) => facts(momentOf(period.from + which * hour), change(rose.get(which) ?? 0));
  const line = Array.from({ length: count }, (_, which) => `${which === 0 ? 'M' : 'L'}${(((which + 0.5) / (columns * 24)) * 100).toFixed(2)} ${(100 - ((rose.get(which) ?? 0) / top) * 100).toFixed(2)}`).join('');
  return (
    <>
      <p className="plan-says">{at === null ? lead : say(at)}</p>
      <Plot name={withMore(t('stats.plan.hourName'), lead)} top={{ share: top, steps: 2 }} columns={columns} each={24} count={count} at={at} onAt={setAt} say={say} under={<DayNames columns={columns} />}>
        <path className="now" data-hue={hue ?? undefined} d={line} />
      </Plot>
    </>
  );
}

/** The meter of one kind of models beside the one for all. */
function OfModel({ meter, period, isHours, hue, now }: { meter: Meter; period: Period; isHours: boolean; hue: number | null; now: number }) {
  const { at, point, onAt } = useRead(period);
  const name = nameOfMeter(meter, false, null);
  const columns = columnsOf(period);
  const top = roundUp(Math.max(0.1, ...period.points.map(({ share }) => share)));
  const say = (on: number) => facts(nameOfDay(period, on), period.days[on] == null ? t('stats.plan.unheard') : change(period.days[on]!));
  return (
    <div className="plan-model">
      {/* Read in the place of its number: a line that came with the pointer would push the curve away from under it. */}
      <h3>{upperFirst(name)} <span>{at === null ? exact(period.share) : point ? sayPoint(point) : say(at)}</span></h3>
      {isHours ? <Hours lead={upperFirst(t('list.plan.used', { share: exact(period.share) }))} period={period} now={now} hue={hue} /> : (
        <Plot
          name={withMore(name, t('list.plan.used', { share: exact(period.share) }))} top={{ share: top, steps: 2 }} columns={columns} count={period.days.length} at={at} onAt={onAt} say={say}
          under={<><DayNames columns={columns} />{columns <= fewDays && <div className="under-days" aria-hidden="true">{Array.from({ length: columns }, (_, on) => <p key={on}>{period.days[on] != null && <Change by={period.days[on]!} />}</p>)}</div>}</>}
        >
          <path className="now" data-hue={hue ?? undefined} d={stepsOf(period.points, period.from, period.to, top)} />
          <path className="end" data-hue={hue ?? undefined} d={endOf(period.points, period.from, period.to, top)} />
          {point && <path className="end" data-hue={hue ?? undefined} d={endOf([point], period.from, period.to, top)} />}
        </Plot>
      )}
    </div>
  );
}

/** Every period in numbers. A press looks at that one in the charts above. */
function Periods({ meter, measure, which, onWhich, now }: { meter: Meter; measure: Measure; which: number; onWhich: (which: number) => void; now: number }) {
  const word = t(meter.span === 'week' ? 'stats.week' : 'stats.plan.monthOne');
  return (
    <div className="plan-periods">
      <table>
        <caption>{t(meter.span === 'week' ? 'stats.plan.weekName' : 'stats.plan.monthName')}</caption>
        <thead><tr><th scope="col">{word}</th><th scope="col">{t('stats.plan.used')}</th><th scope="col">{t(measure.isPriced ? 'stats.plan.spend' : 'stats.token')}</th><th scope="col">{t('stats.plan.perPart', { share: exact(0.01) })}</th><th scope="col">{t('stats.models')}</th></tr></thead>
        <tbody>
          {meter.periods.map((period, index) => {
            const parts = measure.partsOf(period.spent);
            const sum = measure.sumOf(period.spent);
            return (
              // The whole line, as it lights up whole. Its button is for keys and a screen reader: a press on it comes here too.
              <tr key={period.to} data-on={index === which || undefined} onClick={() => onWhich(index)}>
                <th scope="row"><button type="button" aria-pressed={index === which}><bdi>{spanOf(period)}</bdi>{period.to > now && <small>{t('stats.plan.running')}</small>}</button></th>
                <td>{exact(period.share)}</td>
                <td>{sum > 0 ? measure.write(sum) : t('stats.notUsed')}</td>
                <td>{sum > 0 && period.rose >= 0.01 ? measure.write(sum / (period.rose * 100)) : '–'}</td>
                <td><Models parts={parts} sum={sum} write={measure.write} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Models({ parts, sum, write }: { parts: Part[]; sum: number; write: Measure['write'] }) {
  const words = parts.map((part) => `${others(part)} ${write(part.value)}`).join('\n');
  let x = 0;
  return (
    <svg className="bars" role="img" aria-label={words || t('stats.notUsed')}>
      <title>{words}</title>
      {parts.map(({ name, hue, value }) => {
        const width = (value / sum) * 100;
        x += width;
        return <rect key={name} data-hue={hue ?? undefined} x={`${x - width}%`} width={`${width}%`} height="100%" />;
      })}
    </svg>
  );
}

/** The windows of a few hours, each as high as it became full. */
function Windows({ windows, now }: { windows: PlanHistory['windows'][number]['last']; now: number }) {
  const [at, setAt] = useState<number | null>(null);
  // A few of them are no wall.
  const places = Math.max(24, windows.length);
  const say = (which: number) => facts(clockOf(windows[which]!.to - 5 * hour, now), t('list.plan.used', { share: exact(windows[which]!.share) }));
  const sum = t('stats.plan.windowsAbout', { number: windows.length, share: exact(Math.max(...windows.map((one) => one.share))) });
  return (
    <div className="plan-windows">
      <h3>{t('stats.plan.windows')}</h3>
      <p>{at === null ? sum : say(at)}</p>
      <Plot name={withMore(t('stats.plan.windows'), sum)} columns={1} each={places} count={windows.length} at={at} onAt={setAt} say={say}>
        {windows.map(({ to, share }, which) => {
          const height = Math.max(3, share * 100);
          return <rect key={to} data-near-end={isNearEnd({ share, blocked: false }) || undefined} x={((which + 0.08) * 100) / places} width={84 / places} y={100 - height} height={height} />;
        })}
      </Plot>
    </div>
  );
}
