import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { t } from '../words/words.ts';
import { nameOf, type Period, type Wish } from './periods.ts';

/** Which days: how many, and how far back. */
export function PeriodChoice({ wish, period, units, onChange }: { wish: Wish; period: Period; units: Wish['unit'][]; onChange: (wish: Wish) => void }) {
  const when = nameOf(wish, period);
  const step = (by: number) => onChange({ ...wish, back: Math.max(0, wish.back + by) });
  return (
    <>
      <Choice name={t('stats.unit')} value={wish.unit} options={units.map((value) => ({ value, label: t(`stats.${value}`) }))} onChange={(unit) => onChange({ unit, back: 0 })} />
      {wish.unit !== 'all' && (
        <div className="stats-when" role="group" aria-label={when}>
          <Button kind="bare" icon={ChevronLeft} hint={t('stats.before')} onPress={() => step(1)} />
          <output>{when}</output>
          <Button kind="bare" icon={ChevronRight} hint={t('stats.after')} off={wish.back === 0} onPress={() => step(-1)} />
        </div>
      )}
    </>
  );
}
