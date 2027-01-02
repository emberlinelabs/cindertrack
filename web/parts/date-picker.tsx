import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { dated, languageNow, t } from '../words/words.ts';
import { Button } from './button.tsx';
import './date-picker.css';

// A day is written as the field of the browser has it, "2027-01-31", and reckoned without a zone: no clock is set forward in between.
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
const atOf = (day: string): number => Date.parse(`${day}T00:00Z`);
const addDays = (day: string, count: number): string => dayOf(atOf(day) + count * 86_400_000);
/** The same day some months on, or the last one where that month is shorter. */
export function addMonths(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
  return dayOf(Date.UTC(year, month - 1 + count, Math.min(date, last)));
}
/** Today, by the clock of this place. */
const today = (): string => dayOf(Date.now() - new Date().getTimezoneOffset() * 60_000);
const said = (day: string, options: Intl.DateTimeFormatOptions) => dated(atOf(day), { ...options, timeZone: 'UTC' });

/** 1 is Monday, 7 Sunday. */
function firstOfWeek(): number {
  const locale = new Intl.Locale(languageNow()) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}

/** The days of a month, one week a line, with those around it that fill the first and the last. */
export function weeksOf(day: string, first = firstOfWeek()): string[][] {
  const begin = `${day.slice(0, 7)}-01`;
  const before = (new Date(atOf(begin)).getUTCDay() - (first % 7) + 7) % 7;
  const from = addDays(begin, -before);
  const count = Math.ceil((before + Number(addDays(addMonths(begin, 1), -1).slice(8))) / 7);
  return Array.from({ length: count }, (_, week) => Array.from({ length: 7 }, (_, at) => addDays(from, week * 7 + at)));
}

/** A month to choose a day from. The arrows go by days and weeks, Page Up and Page Down by months. `min`, `max`: days too, the first and the last there may be. */
export function Calendar({ value, min, max, onPick }: { value: string; min?: string | undefined; max?: string | undefined; onPick: (day: string) => void }) {
  const clamp = (day: string) => (min && day < min ? min : max && day > max ? max : day);
  const [at, setAt] = useState(() => clamp(value || today()));
  const grid = useRef<HTMLTableElement>(null);
  const byKey = useRef(false);
  useEffect(() => {
    if (byKey.current) grid.current!.querySelector<HTMLElement>('[tabindex="0"]')!.focus();
    byKey.current = false;
  }, [at]);
  const weeks = weeksOf(at);
  const press = (event: KeyboardEvent) => {
    const forth = document.documentElement.dir === 'rtl' ? -1 : 1;
    const week = weeks.find((days) => days.includes(at))!;
    const next = { ArrowLeft: addDays(at, -forth), ArrowRight: addDays(at, forth), ArrowUp: addDays(at, -7), ArrowDown: addDays(at, 7), PageUp: addMonths(at, -1), PageDown: addMonths(at, 1), Home: week[0]!, End: week[6]! }[event.key];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    byKey.current = clamp(next) !== at;
    setAt(clamp(next));
  };
  const month = at.slice(0, 7);
  const now = today();
  return (
    <div className="date-picker">
      <header>
        <Button icon={ChevronLeft} hint={t('parts.monthBefore')} off={Boolean(min && month <= min.slice(0, 7))} onPress={() => setAt(clamp(addMonths(at, -1)))} />
        <b role="status">{said(at, { month: 'long', year: 'numeric' })}</b>
        <Button icon={ChevronRight} hint={t('parts.monthAfter')} off={Boolean(max && month >= max.slice(0, 7))} onPress={() => setAt(clamp(addMonths(at, 1)))} />
      </header>
      <table ref={grid} role="grid" aria-label={said(at, { month: 'long', year: 'numeric' })} onKeyDown={press}>
        <thead><tr>{weeks[0]!.map((day) => <th key={day} scope="col" abbr={said(day, { weekday: 'long' })}>{said(day, { weekday: 'narrow' })}</th>)}</tr></thead>
        <tbody>
          {weeks.map((days) => (
            <tr key={days[0]}>
              {days.map((day) => (
                <td key={day} role="gridcell" aria-selected={day === value}>
                  <button
                    type="button" tabIndex={day === at ? 0 : -1} data-first={day === at ? '' : undefined} aria-label={said(day, { dateStyle: 'full' })} aria-current={day === now ? 'date' : undefined}
                    data-other={day.slice(0, 7) !== month || undefined} disabled={clamp(day) !== day} onClick={() => { setAt(day); onPick(day); }}
                  >{Number(day.slice(8))}</button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
