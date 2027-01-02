import { useEffect, useRef, useState, type ReactNode } from 'react';

import { useClock } from '../list/clock.ts';
import { clockOf } from '../list/times.ts';
import { Button } from '../parts/button.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { t } from '../words/words.ts';
import { useMoments, type Later } from './later.tsx';
import './later.css';

const minute = 60_000;
const year = 365 * 24 * 60 * minute;
/** As the field of the browser writes a moment: in the time of this place, without its zone. */
const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * minute).toISOString().slice(0, 16);

export default function Moments({ payer, beside, isSet, onPick }: { payer: string; beside: string; isSet: boolean; onPick(later: Later | null): void }): ReactNode {
  const moments = useMoments(payer, beside);
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const [own, setOwn] = useState('');
  const at = own ? new Date(own).getTime() : NaN;
  const isRight = at > now && at < now + year;
  const all = useRef<HTMLDivElement>(null);
  // What it lies in has given the focus already, unless this came only now.
  useEffect(() => { if (!all.current!.closest('[data-by="by-hand"]')) all.current!.querySelector<HTMLElement>('[data-first]')?.focus(); }, []);
  return (
    <div className="later" ref={all}>
      {moments.map(({ label, later }, index) => (
        <button key={`${index} ${label}`} type="button" role="menuitem" data-first={index === 0 ? '' : undefined} onClick={() => onPick(later)}><bdi>{label}</bdi><small>{clockOf(later.at, now)}</small></button>
      ))}
      {isSet && <button type="button" role="menuitem" onClick={() => onPick(null)}><bdi>{t('box.notLater')}</bdi></button>}
      {/* No form: it stands in the one of the message box. */}
      <div className="own">
        <MomentField
          type="datetime-local" aria-label={t('list.sleep.own')} min={local(now + minute)} max={local(now + year)} value={own} onChange={(event) => setOwn(event.target.value)}
          onKeyDown={(event) => { if (event.key !== 'Enter') return; event.preventDefault(); if (isRight) onPick({ at }); }}
        />
        <Button label={t('box.setTime')} off={!isRight} onPress={() => onPick({ at })} />
      </div>
    </div>
  );
}
