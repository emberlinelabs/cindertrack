import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useFeature } from '../frame/features.ts';
import { useKept } from '../frame/kept.ts';
import { Own } from '../frame/own.tsx';
import { Button } from '../parts/button.tsx';
import { Choice } from '../parts/choice.tsx';
import { t } from '../words/words.ts';
import { nameOf, type Period, type Wish } from './periods.ts';

/** What was chosen last. Days of one's own count only in a shape where they can be chosen; they stay kept, and are there again with it. */
export function useWish(key: string, first: Wish): [Wish, (wish: Wish) => void] {
  const [kept, setWish] = useKept<Wish>(key, first);
  const hasOwn = useFeature('figures');
  return [kept.days && !hasOwn ? { unit: kept.unit, back: kept.back } : kept, setWish];
}

/** Which days: how many, and how far back. */
export function PeriodChoice({ wish, period, units, onChange }: { wish: Wish; period: Period; units: Wish['unit'][]; onChange: (wish: Wish) => void }) {
  const when = nameOf(wish, period);
  const step = (by: number) => onChange({ unit: wish.unit, back: Math.max(0, wish.back + by) });
  return (
    <>
      <Choice name={t('stats.unit')} value={wish.days ? null : wish.unit} options={units.map((value) => ({ value, label: t(`stats.${value}`) }))} onChange={(unit) => onChange({ unit, back: 0 })} />
      <Own is="OwnRange" wish={wish} period={period} onChange={onChange} />
      {wish.unit !== 'all' && !wish.days && (
        <div className="stats-when" role="group" aria-label={when}>
          <Button kind="bare" icon={ChevronLeft} hint={t('stats.before')} onPress={() => step(1)} />
          <output>{when}</output>
          <Button kind="bare" icon={ChevronRight} hint={t('stats.after')} off={wish.back === 0} onPress={() => step(-1)} />
        </div>
      )}
    </>
  );
}
