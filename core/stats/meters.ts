import { abouts } from '../../adapters/index.ts';
import type { Course } from '../../protocol/stats.ts';
import type { Store } from '../store/open.ts';
import { aheadOf, week } from './pace.ts';

/** Where the week leads that runs now, by the reckoning of `pace.ts`. */
export const metersOf = (store: Pick<Store, 'planReadings'>, now: number): Course['meters'] => abouts().flatMap(({ id: adapter, meters }) => {
  const last = meters && store.planReadings.newest(adapter).find(({ id }) => id === meters.week);
  return last?.resetsAt && last.resetsAt > now ? [{ adapter, to: last.resetsAt, ahead: aheadOf(last, week, now) }] : [];
});
