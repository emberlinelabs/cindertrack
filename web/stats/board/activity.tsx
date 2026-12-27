import { useState, type KeyboardEvent } from 'react';
import { ActivitySchema, type Stats } from '../../../protocol/stats.ts';
import { addressOf } from '../../frame/place.ts';
import { useAsked } from '../../live/use-asked.ts';
import { Button } from '../../parts/button.tsx';
import { Notice } from '../../parts/notice.tsx';
import { duration, share, t } from '../../words/words.ts';
import { dateOf, nameOfDay } from '../periods.ts';
import { cellsOf, streakOf, type Cell } from './days.ts';
import { textOf } from './measures.ts';

const day = 86_400_000;
/** Half as wide as high, so that they lie in each other's gaps. */
const [wide, high] = [16, 14];
const hexagon = 'M0-8.4 7.3-4.2V4.2L0 8.4-7.3 4.2V-4.2Z';
const placeOf = ({ row, column }: Cell) => `translate(${column * wide + 8 + (row % 2) * (wide / 2)} ${row * high + 9})`;

/** The last twelve weeks, each day as warm as agents worked long on it; and what these weeks and the chats of the board come to. */
export function ActivityPart({ project, now, stats, onDay }: { project: string | null; now: number; stats: Stats; onDay?: ((day: string) => void) | undefined }) {
  const { value, error, again } = useAsked(ActivitySchema, `/api/stats/activity${project ? `?${new URLSearchParams({ project })}` : ''}`, now);
  const [at, setAt] = useState<number | null>(null);
  if (error && !value) return <Notice level="trouble" answers={<Button kind="bare" label={t('state.tryAgain')} onPress={again} />}>{error.message}</Notice>;
  if (!value || value.days.length === 0) return null;
  const cells = cellsOf(value);
  const active = value.days.length;
  const { now: streak, longest } = streakOf(cells);
  const busiest = value.days.reduce((most, one) => (one.time > most.time ? one : most));
  const seen = at === null ? null : cells[Math.min(at, cells.length - 1)]!;
  const says = ({ day: name, time }: Cell) => `${nameOfDay(name)}: ${time === 0 ? t('stats.notUsed') : duration(time)}`;
  const press = (event: KeyboardEvent<SVGSVGElement>) => {
    const isBack = document.dir === 'rtl';
    const by = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: isBack ? 7 : -7, ArrowRight: isBack ? -7 : 7, Home: -cells.length, End: cells.length }[event.key];
    if (event.key === 'Enter' && seen?.time) return onDay?.(seen.day);
    if (by === undefined) return;
    event.preventDefault();
    setAt(Math.min(cells.length - 1, Math.max(0, (at ?? cells.length - 1) + by)));
  };
  const weekday = (row: number) => new Intl.DateTimeFormat(document.documentElement.lang || 'en', { weekday: 'short' }).format(dateOf(`2026-12-${21 + row}`));
  const width = (cells.at(-1)!.column + 1) * wide + 9;
  return (
    <section className="activity">
      <header><h2>{t('stats.activity.name')}</h2><output>{seen ? says(seen) : t('stats.activity.why', { count: cells.length })}</output></header>
      <div className="weeks-of-days">
        <p aria-hidden="true">{[0, 2, 4].map((row) => <small key={row}>{weekday(row)}</small>)}</p>
        <svg viewBox={`0 0 ${width} ${7 * high + 5}`} role="slider" tabIndex={0} aria-label={t('stats.activity.name')} aria-valuemin={0} aria-valuemax={cells.length - 1} aria-valuenow={at ?? cells.length - 1} aria-valuetext={says(seen ?? cells.at(-1)!)} onKeyDown={press} onBlur={() => setAt(null)} onPointerLeave={() => setAt(null)}>
          {cells.map((cell, index) => <path key={cell.day} d={hexagon} transform={placeOf(cell)} data-level={cell.level} data-here={seen === cell || undefined} onPointerEnter={() => setAt(index)} onPointerDown={() => setAt(index)} onClick={() => { if (cell.time) onDay?.(cell.day); }} />)}
        </svg>
      </div>
      <p className="levels" aria-hidden="true"><small>{t('stats.activity.less')}</small><svg viewBox="0 0 80 18">{[0, 1, 2, 3, 4].map((level) => <path key={level} d={hexagon} data-level={level} transform={`translate(${level * wide + 8} 9)`} />)}</svg><small>{t('stats.activity.more')}</small></p>
      <dl>
        <div className="large"><dt>{t('stats.activity.days')}</dt><dd><b>{active}</b><small>{t('stats.activity.ofDays', { share: share(active / cells.length), count: cells.length })}</small></dd></div>
        <div className="large"><dt>{t('stats.activity.streak')}</dt><dd><b>{duration(streak * day)}</b><small>{t('stats.activity.longest', { time: duration(longest * day) })}</small></dd></div>
        <div><dt>{t('stats.activity.busiest')}</dt><dd>{nameOfDay(busiest.day)}<small>{duration(busiest.time)}</small></dd></div>
        {stats.longest && <div><dt>{t('stats.activity.longestChat')}</dt><dd><a href={addressOf({ view: 'chat', chatId: stats.longest.chatId })}><bdi>{stats.longest.title}</bdi></a><small>{duration(stats.longest.time)}</small></dd></div>}
        {stats.chatCount > 0 && <div><dt>{t('stats.activity.average')}</dt><dd>{duration(stats.total.time / stats.chatCount)}</dd></div>}
        {stats.chatCount > 0 && stats.total.price !== null && <div><dt>{t('stats.activity.averageCost')}</dt><dd>{textOf('price', stats.total.price / stats.chatCount)}</dd></div>}
      </dl>
    </section>
  );
}
