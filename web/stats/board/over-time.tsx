import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Stats } from '../../../protocol/stats.ts';
import { useKept } from '../../frame/kept.ts';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { t } from '../../words/words.ts';
import { nameOfDay, shortDay } from '../periods.ts';
import { curveOf, textOf, topOf, valueOf } from './measures.ts';

type Drawn = 'time' | 'price' | 'tokens';
type Day = { day: string; sum: Stats['days'][number] | null };

/** What was used on each day, one measure at a time: two of them on one axis would say something about each other that is not so. */
export function OverTime({ days, total, onDay, chatId = '' }: { days: Day[]; total: Stats['total']; onDay?: ((day: string) => void) | undefined; chatId?: string | undefined }) {
  const [of, setOf] = useKept<Drawn>(`stats over time ${chatId}`, 'time');
  const [at, setAt] = useState<number | null>(null);
  /** A finger reads a day by a tap, and it stays read; opening it is a second press. */
  const [isTapped, setTapped] = useState(false);
  const hint = useId();
  const values = days.map(({ sum }) => (sum ? (valueOf(of, sum) ?? 0) : 0));
  const top = topOf(of, Math.max(...values));
  const curve = curveOf(values, top);
  const last = days.length - 1;
  const seen = at === null ? null : Math.min(last, at);
  const point = (event: PointerEvent<HTMLElement>) => {
    setTapped(event.pointerType === 'touch');
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const part = (event.clientX - left) / width;
    setAt(Math.round(Math.min(1, Math.max(0, document.dir === 'rtl' ? 1 - part : part)) * last));
  };
  const leave = () => { if (!isTapped) setAt(null); };
  const open = (index: number | null) => { if (index !== null && days[index]?.sum) onDay?.(days[index].day); };
  const press = (event: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -7, PageUp: 7, Home: -last, End: last }[event.key];
    if (event.key === 'Enter' || event.key === ' ') return event.preventDefault(), open(seen);
    if (by === undefined) return;
    event.preventDefault();
    setTapped(false);
    setAt(Math.min(last, Math.max(0, (seen ?? last) + (document.dir === 'rtl' && /Left|Right/.test(event.key) ? -by : by))));
  };
  const name = t('stats.overTime', { what: t(`stats.figures.${of}`) });
  const says = (index: number) => `${nameOfDay(days[index]!.day)}: ${textOf(of, values[index]!)}`;
  const marks = [0, 1 / 4, 2 / 4, 3 / 4, 1].map((part) => Math.round(part * last)).filter((one, index, all) => one !== all[index - 1]);
  return (
    <section className="over-time" data-of={of}>
      <header>
        <h2>{name}<b>{textOf(of, valueOf(of, total))}</b></h2>
        <Choice name={t('stats.measure')} value={of} options={(['time', 'price', 'tokens'] as const).map((value) => ({ value, label: t(`stats.figures.${value}`) }))} onChange={setOf} />
      </header>
      <div
        className="plot" role="slider" tabIndex={0} aria-label={name} aria-valuemin={0} aria-valuemax={last} aria-valuenow={seen ?? last} aria-valuetext={says(seen ?? last)} aria-describedby={onDay && hint} data-opens={onDay && ''}
        onPointerMove={point} onPointerDown={point} onPointerLeave={leave} onBlur={leave} onKeyDown={press} onClick={() => { if (!isTapped) open(seen); }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[0, 50, 100].map((line) => <line key={line} x1="0" x2="100" y1={line} y2={line} />)}
          <path className="under-it" d={`${curve}V100H0Z`} />
          <path className="course" d={curve} />
        </svg>
        <span className="scale" aria-hidden="true"><small>{textOf(of, top)}</small><small>{textOf(of, top / 2)}</small></span>
        {seen !== null && (
          <span className="here" aria-hidden="true" data-side={seen > last / 2 ? 'end' : 'start'} style={{ insetInlineStart: `${(seen / Math.max(1, last)) * 100}%` }}>
            <i style={{ insetBlockStart: `${100 - (values[seen]! / top) * 100}%` }} />
            <span><b>{textOf(of, days[seen]!.sum ? valueOf(of, days[seen]!.sum) : 0)}</b><small>{nameOfDay(days[seen]!.day)}</small></span>
          </span>
        )}
      </div>
      <p className="day-marks" aria-hidden="true">{marks.map((index) => <small key={index}>{shortDay(days[index]!.day)}</small>)}</p>
      {onDay && (
        <div className="day-open">
          {isTapped && seen !== null && days[seen]!.sum ? <Button label={t('stats.openDay', { day: nameOfDay(days[seen]!.day) })} onPress={() => open(seen)} /> : <p id={hint}>{t('stats.pressDay')}</p>}
        </div>
      )}
    </section>
  );
}
