import { lazy, Suspense, type ReactElement, type ReactNode } from 'react';

import type { Outgoing } from '../../protocol/commands.ts';
import { late } from '../frame/late.ts';
import { useClock } from '../list/clock.ts';
import { clockOf, wakings } from '../list/times.ts';
import { Over } from '../parts/over.tsx';
import { t } from '../words/words.ts';
import { useMeters } from './asked.ts';

export type Later = NonNullable<Outgoing['later']>;
const minute = 60_000;

/** Moments one often means: the turns of the day, and when the plan begins anew. `warmUntil`: of the cache, where going on before its end matters. */
export function useMoments(adapter: string, beside: string, warmUntil: number | null = null): { label: string; later: Later }[] {
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const meters = useMeters(adapter, beside);
  const anew = meters.flatMap(({ span, only, resetsAt }) =>
    only === null && resetsAt !== null && resetsAt > now && (span === '5h' || span === 'week')
      ? [{ label: t(span === '5h' ? 'box.whenPlan.five' : 'box.whenPlan.week'), later: { at: resetsAt + minute, plan: true } }] : []);
  return [...wakings(now, warmUntil).map(({ name, at }) => ({ label: t(`list.sleep.${name}`), later: { at } })), ...anew];
}
/** When it goes, in few words. */
export const whenGoes = ({ at }: Later, now: number): string => (at <= now ? t('box.ripe') : clockOf(at, now));

/** The moments, and a field for any other. */
export const Moments = lazy(() => late(() => import('./moments.tsx')));

/** `button` opens them. `onPick(null)`: not later any more. */
export function LaterMenu({ button, adapter, beside, isSet, onPick }: { button: ReactElement; adapter: string; beside: string; isSet: boolean; onPick(later: Later | null): void }): ReactNode {
  return (
    <Over kind="dialog" name={t('box.later')} focus="by-key" button={button}>
      {(close) => <Suspense><Moments adapter={adapter} beside={beside} isSet={isSet} onPick={(later) => { close(); onPick(later); }} /></Suspense>}
    </Over>
  );
}
