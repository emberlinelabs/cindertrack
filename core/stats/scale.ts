import { plans, shareOf } from '../goals/budget.ts';
import { day, dayOf, momentOf } from '../rounds/clock.ts';
import type { Store } from '../store/open.ts';

/** The share of the week a token is reckoned as, times this, for what was used at a moment. */
export type Scale = (adapter: string, at: number) => number;

/** From here on the meter's word is taken for its whole week; below, whole percents say too little. */
export const tells = 0.05;
const keeps = 60_000;

// Kept, because it is slow to find and asked for with every part of every sum.
const noons = new Map<string, number>();
export function noonOf(on: string, zone: string): number {
  const key = `${on} ${zone}`;
  return noons.get(key) ?? noons.set(key, momentOf(`${on}T12:00`, zone)).get(key)!;
}

/** One week of a meter by its days, `to` without. */
interface Week { from: string; to: string; share: number; scale(): number }

/** That of the computer until somebody says where the person is. */
export const zoneOf = ({ settings }: Pick<Store, 'settings'>): string => (settings.get('all', 'days-zone') as string | null) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * How large a person's plan is nobody tells us, nor all that the provider counts: our reckoning may be several times too high. The provider's own meter is
 * the number. Where all that was reckoned for one of its weeks is more than it said then, each part of it is less by as much. Where it is less it stays: the rest was used elsewhere.
 * shortcut: what is used after the meter's last word counts to the day it was said; the agents say it with every turn.
 */
export function scaleOn({ store, now }: { store: Pick<Store, 'settings' | 'planReadings' | 'stats'>; now(): number }): Scale {
  /** The weeks that were told of, the oldest first. What they come to is reckoned once somebody asks, and kept for a minute: caps ask with every step of an agent. */
  const known = new Map<string, { until: number; zone: string; weeks: Week[] }>();

  function weeksOf(adapter: string) {
    const its = known.get(adapter);
    if (its && now() < its.until) return its;
    const plan = plans[adapter];
    const zone = zoneOf(store);
    const weeks: Week[] = !plan ? [] : store.planReadings.windows(adapter, plan.meter).map(({ share, resetsAt, at }) => {
      const from = resetsAt - 7 * day;
      let scale: number | null = null;
      return {
        from: dayOf(from, zone), to: dayOf(resetsAt, zone), share,
        scale() {
          if (scale !== null) return scale;
          // As the page has the weeks of the provider: the day on which one ends is the first of the next.
          const parts = store.stats.byDay({ from: dayOf(from, zone), to: dayOf(Math.min(at, resetsAt - day), zone), projectId: null });
          const reckoned = parts.reduce((sum, part) => (part.adapter === adapter && !part.byKey ? sum + shareOf(part, part.model, plan)! : sum), 0);
          return (scale = reckoned > share ? share / reckoned : 1);
        },
      };
    });
    const next = { until: now() + keeps, zone, weeks };
    known.set(adapter, next);
    return next;
  }

  return (adapter, at) => {
    const { zone, weeks } = weeksOf(adapter);
    if (weeks.length === 0) return 1;
    const on = dayOf(at, zone);
    const its = weeks.findLast(({ from, to }) => on >= from && on < to);
    if (its && its.share >= tells) return its.scale();
    // The week has just begun, or nobody told of it: as in the last one before, else in the first that is known.
    const sure = weeks.filter(({ share }) => share >= tells);
    return (sure.findLast(({ from }) => from < (its?.from ?? on)) ?? its ?? sure[0])?.scale() ?? 1;
  };
}
