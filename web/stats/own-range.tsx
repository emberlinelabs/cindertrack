import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../parts/button.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { Over } from '../parts/over.tsx';
import { t } from '../words/words.ts';
import { daysAfter, daysOf, nameOf, type Period, type Wish } from './periods.ts';
import './own-range.css';

export interface OwnRangeProps { wish: Wish; period: Period; onChange: (wish: Wish) => void }

/** Nothing was used before there were agents. */
const first = '2024-01-01';

/** Any days one likes, by their first and last, or one of those that are asked for most. */
export function OwnRange({ wish, period, onChange }: OwnRangeProps) {
  return (
    <Over kind="dialog" name={t('range.name')} focus="always" fills button={<Button icon={CalendarDays} label={wish.days ? nameOf(wish, period) : t('range.own')} on={wish.days !== undefined} opens />}>
      {(close) => <Range period={period} onPick={(days) => { close(); onChange({ unit: 'month', back: 0, days }); }} />}
    </Over>
  );
}

function Range({ period, onPick }: { period: Period; onPick: (days: Period) => void }) {
  const now = Date.now();
  const today = new Date(now).toLocaleDateString('sv');
  const [from, setFrom] = useState(period.from < first ? first : period.from);
  const [to, setTo] = useState(period.to > today ? today : period.to);
  const month = `${today.slice(0, 7)}-01`;
  const before = daysAfter(month, -1);
  const presets = [
    ['yesterday', { from: daysAfter(today, -1), to: daysAfter(today, -1) }], ['seven', { from: daysAfter(today, -6), to: today }], ['fortnight', { from: daysAfter(today, -13), to: today }],
    ['month', { from: month, to: today }], ['before', { from: `${before.slice(0, 7)}-01`, to: before }], ['year', { from: `${today.slice(0, 4)}-01-01`, to: today }],
  ] as const;
  const isRight = from !== '' && to !== '' && from >= first && from <= to && to <= today;
  return (
    <form className="own-range" onSubmit={(event) => { event.preventDefault(); if (isRight) onPick({ from, to }); }}>
      <ul>{presets.map(([name, days]) => <li key={name}><Button kind="bare" label={t(`range.presets.${name}`)} on={days.from === from && days.to === to} onPress={() => { setFrom(days.from); setTo(days.to); }} /></li>)}</ul>
      <div>
        <label>{t('range.from')}<MomentField type="date" value={from} min={first} max={to || today} data-first="" onChange={(event) => setFrom(event.target.value)} onPicked={setFrom} /></label>
        <label>{t('range.to')}<MomentField type="date" value={to} min={from || first} max={today} onChange={(event) => setTo(event.target.value)} onPicked={setTo} /></label>
        <p role="status">{isRight ? t('range.days', { count: daysOf({ from, to }, now).length }) : t('range.wrong')}</p>
      </div>
      <footer><Button kind="main" label={t('range.show')} off={!isRight} onPress={() => onPick({ from, to })} /></footer>
    </form>
  );
}
