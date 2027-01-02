import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ToolsSchema, type Stats } from '../../../protocol/stats.ts';
import { useKept } from '../../frame/kept.ts';
import { useNames } from '../../goals/names.ts';
import { useAsked } from '../../live/use-asked.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Notice } from '../../parts/notice.tsx';
import { Pane } from '../../parts/pane.tsx';
import { facts, number, share, short, t } from '../../words/words.ts';
import { tokensOf } from '../numbers.ts';
import { daysOf, nameOfDay, shortDay } from '../periods.ts';
import type { Query } from './by-what.tsx';
import { changeOf, curveOf, textOf, topOf } from './measures.ts';
import './panes.css';

type Day = Stats['days'][number];
export interface FigurePanesProps { stats: Stats; days: { day: string; sum: Day | null }[]; query: Query; now: number }

/** Under the course of the days: who used it, how much of it came out of the cache, and with which tools. */
export function FigurePanes({ stats, days, query, now }: FigurePanesProps) {
  return (
    <div className="stat-panes">
      <ByAgent stats={stats} days={days} />
      <Cache stats={stats} />
      <ToolDays query={query} now={now} />
    </div>
  );
}

const measures = ['tokens', 'time', 'price'] as const;
type Measure = (typeof measures)[number];
/** As many agents have a colour of their own as there are colours; all others are one line together. */
const named = 4;
const valueOf = (day: Day | null, adapter: string, measure: Measure) => day?.agents?.find((one) => one.adapter === adapter)?.[measure] ?? 0;

function ByAgent({ stats, days }: Pick<FigurePanesProps, 'stats' | 'days'>) {
  const [wanted, setMeasure] = useKept<Measure>('stats agents by', 'tokens');
  const [at, setAt] = useState<number | null>(null);
  const nameOf = useNames();
  const sumOf = (adapter: string, measure: Measure) => days.reduce((sum, { sum: day }) => sum + valueOf(day, adapter, measure), 0);
  const has = measures.filter((one) => stats.agents.some(({ adapter }) => sumOf(adapter, one) > 0));
  const measure = has.includes(wanted) ? wanted : (has[0] ?? 'tokens');
  const all = stats.agents.map(({ adapter }) => ({ adapter, sum: sumOf(adapter, measure) })).filter(({ sum }) => sum > 0).sort((a, b) => b.sum - a.sum);
  // An older core does not tell them apart.
  if (all.length === 0) return null;
  // Which colour an agent has goes by its tokens, whatever is measured.
  const ranks = new Map(stats.agents.map(({ adapter }) => ({ adapter, sum: sumOf(adapter, 'tokens') })).sort((a, b) => b.sum - a.sum).map(({ adapter }, rank) => [adapter, rank]));
  const hueOf = (adapter: string) => (ranks.get(adapter)! < named ? ranks.get(adapter)! + 1 : 0);
  const last = days.length - 1;
  const seen = at === null ? null : Math.min(last, at);
  const shownOf = (adapter: string, sum: number) => (seen === null ? sum : valueOf(days[seen]!.sum, adapter, measure));
  const total = all.reduce((sum, one) => sum + shownOf(one.adapter, one.sum), 0);
  const top = topOf(measure, Math.max(...all.flatMap(({ adapter }) => days.map(({ sum }) => valueOf(sum, adapter, measure)))));
  const point = (event: PointerEvent<HTMLElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - left) / width;
    setAt(Math.round(Math.min(1, Math.max(0, document.dir === 'rtl' ? 1 - part : part)) * last));
  };
  const press = (event: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -7, PageUp: 7, Home: -last, End: last }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    setAt(Math.min(last, Math.max(0, (seen ?? last) + (document.dir === 'rtl' && /Left|Right/.test(event.key) ? -by : by))));
  };
  const when = seen === null ? t('figures.allDays', { count: days.length }) : nameOfDay(days[seen]!.day);
  return (
    <Pane name={t('figures.byAgent')} end={has.length > 1 && <Choice name={t('stats.measure')} look="pills" value={measure} options={has.map((value) => ({ value, label: t(`stats.figures.${value}`) }))} onChange={setMeasure} />}>
      <div className="stat-pane">
        <p className="lead"><b>{textOf(measure, total)}</b> <small role="status">{when}</small></p>
        {days.length > 1 && (
          <div
            className="agent-lines" role="slider" tabIndex={0} aria-label={t('figures.byAgent')} aria-valuemin={0} aria-valuemax={last} aria-valuenow={seen ?? last} aria-valuetext={facts(when, ...all.map(({ adapter, sum }) => t('state.with', { what: nameOf({ adapter, model: null }), more: textOf(measure, shownOf(adapter, sum)) })))}
            onPointerMove={point} onPointerDown={point} onPointerLeave={(event) => { if (event.pointerType !== 'touch') setAt(null); }} onBlur={() => setAt(null)} onKeyDown={press}
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {[0, 50, 100].map((line) => <line key={line} x1="0" x2="100" y1={line} y2={line} />)}
              {all.toReversed().map(({ adapter }) => <path key={adapter} data-hue={hueOf(adapter)} d={curveOf(days.map(({ sum }) => valueOf(sum, adapter, measure)), top)} />)}
            </svg>
            <span className="scale" aria-hidden="true"><small>{textOf(measure, top)}</small></span>
            {seen !== null && <i aria-hidden="true" style={{ insetInlineStart: `${(seen / Math.max(1, last)) * 100}%` }} />}
          </div>
        )}
        {days.length > 1 && <p className="ends" aria-hidden="true"><small>{shortDay(days[0]!.day)}</small><small>{shortDay(days[last]!.day)}</small></p>}
        <ul>
          {all.map(({ adapter, sum }) => {
            const value = shownOf(adapter, sum);
            return <li key={adapter} data-hue={hueOf(adapter)}><i aria-hidden="true" /><Logo of={adapter} /><span>{nameOf({ adapter, model: null })}</span><b>{textOf(measure, value)}</b><small>{share(total > 0 ? Math.round((value / total) * 100) / 100 : 0)}</small></li>;
          })}
        </ul>
      </div>
    </Pane>
  );
}

const inOf = ({ input, cacheRead, cacheWritten }: Pick<Stats['total'], 'input' | 'cacheRead' | 'cacheWritten'>) => input + cacheRead + cacheWritten;
const places = ['cacheRead', 'cacheWritten', 'input'] as const;

/** What agents read again out of the cache of their provider, and what had to be reckoned anew. */
function Cache({ stats: { total, before, agents } }: Pick<FigurePanesProps, 'stats'>) {
  const nameOf = useNames();
  const all = inOf(total);
  // Nobody told of a cache: then there is nothing to say of it.
  if (all === 0 || total.cacheRead + total.cacheWritten === 0) return null;
  const was = before && inOf(before) > 0 ? before.cacheRead / inOf(before) : null;
  const change = was === null ? null : changeOf(total.cacheRead / all, was);
  const part = (value: number, of: number) => share(Math.round((value / of) * 100) / 100);
  return (
    <Pane name={t('figures.cache')} note={t('figures.cacheNote')} foot={total.lost.tokens > 0 && <p>{t('figures.coldTokens', { count: total.cold, tokens: short(total.lost.tokens) })}</p>}>
      <div className="stat-pane">
        <p className="lead"><b>{part(total.cacheRead, all)}</b> <small>{change && before ? t('stats.change', { change, count: before.days }) : t('figures.ofInput', { tokens: short(all) })}</small></p>
        <dl>{places.map((place) => <div key={place} data-place={place}><dt>{t(`figures.places.${place}`)}</dt><dd>{short(total[place])}</dd></div>)}</dl>
        <ul>
          {agents.filter((one) => inOf(one) > 0).map((one) => (
            <li key={one.adapter} className="with-bar">
              <Logo of={one.adapter} /><span>{nameOf({ adapter: one.adapter, model: null })}</span><b>{part(one.cacheRead, inOf(one))}</b>
              <span className="parted" aria-hidden="true">{places.map((place) => one[place] > 0 && <i key={place} data-place={place} style={{ flexGrow: one[place] / inOf(one) }} />)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Pane>
  );
}

const steps = 4;

/** A row for each kind of tool, a dot for each day, the larger the more often it was used. */
function ToolDays({ query, now }: Pick<FigurePanesProps, 'query' | 'now'>): ReactNode {
  const { value, error, again } = useAsked(ToolsSchema, `/api/stats/tools?${new URLSearchParams(query)}`, now);
  if (error && !value) return <Pane name={t('figures.tools')}><div className="stat-pane"><Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: error.message })}</Notice></div></Pane>;
  if (!value || value.kinds.length === 0) return null;
  const days = daysOf({ from: value.from, to: value.to }, now);
  const most = Math.max(...value.kinds.flatMap(({ days: its }) => its.map(({ count }) => count)));
  const levelOf = (count: number) => (count === 0 ? 0 : Math.max(1, Math.ceil((count / most) * steps)));
  return (
    <Pane name={t('figures.tools')} note={t('figures.toolDays', { count: days.length })} end={t('figures.calls', { count: value.kinds.reduce((sum, { count }) => sum + count, 0) })}>
      <div className="stat-pane">
        <table className="tool-days">
          <tbody>
            {value.kinds.map(({ kind, count, failed, days: its }) => (
              <tr key={kind}>
                <th scope="row">{t(`figures.kinds.${kind === 'other' ? 'unknown' : (kind as 'run')}`)}</th>
                <td className="dots"><span role="img" aria-label={facts(...its.map((one) => t('state.with', { what: nameOfDay(one.day), more: number(one.count) })))}>{days.map((day) => { const many = its.find((one) => one.day === day)?.count ?? 0; return <i key={day} data-level={levelOf(many)} title={facts(nameOfDay(day), number(many))} />; })}</span></td>
                <td><b>{number(count)}</b></td>
                <td>{failed > 0 && <small>{t('flow.fails', { count: failed })}</small>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="ends" aria-hidden="true"><small>{shortDay(days[0]!)}</small><small>{shortDay(days.at(-1)!)}</small></p>
      </div>
    </Pane>
  );
}
