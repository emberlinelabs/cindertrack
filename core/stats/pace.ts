import type { Stats } from '../../protocol/stats.ts';
import { abouts } from '../../adapters/index.ts';
import { day } from '../rounds/clock.ts';
import type { Store } from '../store/open.ts';
import type { PlanReading } from '../store/settings.ts';

type Pace = Stats['pace'][number];
export const week = 7 * day;

/** One day says little about seven, and what was said a day ago little about now. */
const least = day;

/** When the time that this reading is of is used up, or why nobody can say. `length`: of that time. */
export function paceOfReading({ share, resetsAt, at, blocked }: PlanReading, length: number, now: number): Pick<Pace, 'endsAt' | 'why'> {
  const not = (why: Pace['why']) => ({ endsAt: null, why });
  if (resetsAt === null) return not('no-end');
  // That week is over, and of the new one nothing was said yet.
  if (now - at > least || resetsAt <= now) return not('old');
  if (blocked || share >= 1) return not('full');
  const gone = at - (resetsAt - length);
  if (gone < least) return not('early');
  if (share <= 0) return not('unused');
  const endsAt = at + Math.round(((1 - share) / share) * gone);
  return endsAt >= resetsAt ? not('lasts') : { endsAt, why: null };
}

/** Where that leads: to the end with so much used, or to all of it before. */
export function aheadOf(reading: PlanReading, length: number, now: number): { at: number; share: number } | null {
  const { endsAt, why } = paceOfReading(reading, length, now);
  if (endsAt !== null) return { at: endsAt, share: 1 };
  if (why !== 'lasts') return null;
  const { share, resetsAt, at } = reading;
  return { at: resetsAt!, share: Math.min(1, share * (1 + (resetsAt! - at) / (at - (resetsAt! - length)))) };
}

/** For every agent whose provider told of its week. */
export function paceOf(store: Pick<Store, 'planReadings'>, now: number): Stats['pace'] {
  return abouts().flatMap(({ id: adapter, meters }): Pace[] => {
    const reading = meters && store.planReadings.newest(adapter).find(({ id }) => id === meters.week);
    return reading ? [{ adapter, ...paceOfReading(reading, week, now) }] : [];
  });
}
