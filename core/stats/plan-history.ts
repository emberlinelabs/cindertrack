import { abouts } from '../../adapters/index.ts';
import type { Period, PlanHistory, Spent } from '../../protocol/plan-history.ts';
import { meterOf, withOneMonth } from '../plan.ts';
import { day, dayOf, hour } from '../rounds/clock.ts';
import type { Store } from '../store/open.ts';
import type { SpentDay, SpentTurn, UsedByChat } from '../store/plan-spent.ts';
import type { PlanReading } from '../store/settings.ts';
import { aheadOf, paceOfReading } from './pace.ts';
import { costOf } from './prices.ts';
import { noonOf, zoneOf } from './scale.ts';

type Meter = PlanHistory['meters'][number];
type Point = Period['points'][number];

const lengths = { week: 7 * day, month: 30 * day };
const mostPeriods = 8;
const mostWindows = 40;
/** A turn tells whole percents, the answer to a question tenths: so much less than before is the same number, more is a meter that was set back. */
const wavers = 0.015;
/** A curve needs no finer steps. */
const step = 0.005;

/** An hour more or less, where the clocks changed within a month, is no day of its own. */
const daysIn = (from: number, to: number) => Math.max(1, Math.round((to - from) / day));

const tokensIn = ({ input, cacheRead, cacheWritten, output }: UsedByChat) => input + cacheRead + cacheWritten + output;

interface Window { from: number; to: number; readings: PlanReading[] }

/** What was said, by the reset each reading counts to; the newest first. That reset wavers by seconds, and moves with the time while nothing is used. */
function windowsOf(readings: PlanReading[], length: number): Window[] {
  const found: Window[] = [];
  for (const reading of readings.filter(({ resetsAt }) => resetsAt !== null).sort((a, b) => a.resetsAt! - b.resetsAt! || a.at - b.at)) {
    const last = found.at(-1);
    if (last && reading.resetsAt! - last.to < hour) last.readings.push(reading);
    else found.push({ from: reading.resetsAt! - length, to: reading.resetsAt!, readings: [reading] });
  }
  const kept: Window[] = [];
  for (const window of found.reverse()) {
    const next = kept.at(-1);
    if (!next || window.to <= next.from + hour || window.readings.some(({ share }) => share > 0)) kept.push(window);
  }
  // What another chat still repeats after the end is no word on this time.
  return kept.flatMap((window) => {
    const its = window.readings.filter(({ at }) => at <= window.to).sort((a, b) => a.at - b.at);
    if (its.length === 0) return [];
    // The last word on its end is the one the meter itself shows.
    const to = its.at(-1)!.resetsAt!;
    return [{ from: to - length, to, readings: its }];
  });
}

/** The meter as it went, without its wavering: it only rises, or is set back. */
function levelsOf(readings: PlanReading[]): { points: Point[]; setBack: Period['setBack'] } {
  const points: Point[] = [];
  const setBack: Period['setBack'] = [];
  for (const { at, share } of readings) {
    const last = points.at(-1);
    if (last && share < last.share && last.share - share <= wavers) points.push({ at, share: last.share });
    else {
      if (last && share < last.share) setBack.push({ at, from: last.share, to: share });
      points.push({ at, share });
    }
  }
  return { points, setBack };
}

/** Only where it moved by a step or was set back, with what stood before that, and the last word. */
function thin(points: Point[]): Point[] {
  const kept: Point[] = [];
  points.forEach((one, index) => {
    const [last, before] = [kept.at(-1), points[index - 1]];
    if (last && one.share < before!.share && last !== before) kept.push(before!);
    if (!last || one.share < last.share || one.share - last.share >= step || index === points.length - 1) kept.push(one);
  });
  return kept;
}

function periodOf({ from, to, readings }: Window, now: number): Omit<Period, 'spent'> {
  const { points, setBack } = levelsOf(readings);
  const count = Math.min(daysIn(from, to), Math.ceil((Math.min(now, to) - from) / day));
  const days: Period['days'] = Array.from({ length: Math.max(0, count) }, () => null);
  const hours = new Map<number, number>();
  let rose = 0;
  let level = 0;
  for (const { at, share } of points) {
    const moved = share - level;
    const on = Math.min(days.length - 1, Math.max(0, Math.floor((at - from) / day)));
    if (on >= 0) days[on] = (days[on] ?? 0) + moved;
    // Set back to more than nothing: it was at nothing in between, and rose from there.
    const up = moved < 0 ? share : moved;
    if (up > 0) {
      const which = Math.max(0, Math.floor((at - from) / hour));
      hours.set(which, (hours.get(which) ?? 0) + up);
      rose += up;
    }
    level = share;
  }
  return { from, to, share: level, rose, setBack, points: thin(points), days, hours: [...hours].map(([which, share]) => ({ hour: which, share })) };
}

/** Whether a pool counts this model, by the words of its name: "Claude and GPT models" has `claude-opus-5`. */
const isIn = (pool: string, model: string) => (pool.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).some((word) => !['models', 'model', 'and'].includes(word) && model.toLowerCase().includes(word));

/** The meters of an agent that count a week or longer, or a few hours, each with its last word. */
const metersOf = (store: Pick<Store, 'planReadings'>, adapter: string) => {
  const its = abouts().find(({ id }) => id === adapter)?.meters;
  return withOneMonth(store.planReadings.newest(adapter)).map((newest) => ({ newest, ...meterOf(newest.id, its) }));
};

/** Where the month of the calendar began that ends then; null: none does. */
function beginOfMonth(end: number): number | null {
  const on = new Date(end);
  return end % day === 0 && on.getUTCDate() === 1 ? Date.UTC(on.getUTCFullYear(), on.getUTCMonth() - 1) : null;
}

/** The last weeks or months of one meter, the newest first. `until`: where the next one began, if that was before its end, and never later than now. */
function periodsOf(store: Pick<Store, 'planReadings'>, adapter: string, meter: string, span: keyof typeof lengths, now: number): (Window & { until: number })[] {
  const length = lengths[span];
  const windows = windowsOf(store.planReadings.of(adapter, meter, now - (mostPeriods + 1) * length), length).slice(0, mostPeriods);
  // A month of the calendar is not 30 days: where the one before ended is known, or it ends with the calendar's.
  if (span === 'month') windows.forEach((window, index) => {
    const before = [windows[index + 1]?.to, beginOfMonth(window.to)].find((one) => typeof one === 'number' && Math.abs(window.from - one) <= 3 * day);
    if (before) window.from = before;
  });
  return windows.map((window, index) => ({ ...window, until: Math.min(window.to, windows[index - 1]?.from ?? Infinity, now + 1) }));
}

/** One period with all that was used in it. */
export interface SpentPeriod { from: number; until: number; /** What the provider said last. */ share: number; meter: string; turns: SpentTurn[]; outside: (SpentDay & { at: number })[] }

const isOf = (only: string | null) => (one: UsedByChat) => only === null || isIn(only, one.model);
function outsideIn(store: Store, adapter: string, only: string | null, from: number, until: number): SpentPeriod['outside'] {
  const zone = zoneOf(store);
  // Only its day is known, so it stands where the middle of that lies.
  return store.planSpent.outside(adapter, dayOf(from, zone), dayOf(until, zone)).map((one) => ({ ...one, at: noonOf(one.on, zone) })).filter((one) => one.at >= from && one.at < until && isOf(only)(one));
}

/** The period of this meter that began about then, null: there is none. The end a provider names wavers, so the nearest is meant. */
export function spentPeriodOf(store: Store, adapter: string, meter: string, about: number, now: number): SpentPeriod | null {
  const its = metersOf(store, adapter).find(({ newest }) => newest.id === meter);
  if (!its || (its.span !== 'week' && its.span !== 'month')) return null;
  const window = periodsOf(store, adapter, meter, its.span, now).toSorted((a, b) => Math.abs(a.from - about) - Math.abs(b.from - about))[0];
  if (!window || Math.abs(window.from - about) > day) return null;
  const { from, until, readings } = window;
  return { from, until, share: levelsOf(readings).points.at(-1)!.share, meter, turns: store.planSpent.each(adapter, from, until).filter(isOf(its.only)), outside: outsideIn(store, adapter, its.only, from, until) };
}

/** How the plan of one agent went: each meter of a week or longer by its periods, with what was spent meanwhile. */
export async function planHistoryOf(store: Store, adapter: string, now: number): Promise<PlanHistory> {
  const known = metersOf(store, adapter);
  const meters: Meter[] = [];
  for (const { newest, span, only } of known) {
    if (span !== 'week' && span !== 'month') continue;
    const isPart = only !== null && known.some((one) => one.span === span && one.only === null);
    const windows = periodsOf(store, adapter, newest.id, span, now);
    const periods: Period[] = [];
    for (const window of windows) {
      // Months of a busy year are many turns, and others want an answer meanwhile.
      await new Promise((goOn) => setImmediate(goOn));
      periods.push({ ...periodOf(window, now), spent: isPart ? [] : spentOf(window, only) });
    }
    const whole = windows[0] ? windows[0].to - windows[0].from : lengths[span];
    meters.push({ id: newest.id, span, only, ahead: aheadOf(newest, whole, now), why: paceOfReading(newest, whole, now).why, periods });
  }

  function spentOf({ from, to, until }: Window & { until: number }, only: string | null): Spent[] {
    const last = daysIn(from, to) - 1;
    const used = [...store.planSpent.turns(adapter, from, until), ...outsideIn(store, adapter, only, from, until).map((one) => ({ ...one, day: Math.floor((one.at - from) / day) }))].filter((one) => tokensIn(one) > 0 && isOf(only)(one)).map((one) => ({ ...one, day: Math.min(last, one.day) }));
    return [...Map.groupBy(used, (one) => `${one.day} ${one.model}`).values()].map((some): Spent => {
      const { day: on, model } = some[0]!;
      const prices = some.map((one) => costOf(one, model));
      return { day: on, model, tokens: some.reduce((sum, one) => sum + tokensIn(one), 0), price: prices.includes(null) ? null : prices.reduce<number>((sum, one) => sum + one!, 0) };
    }).sort((a, b) => a.day - b.day);
  }

  const windows = known.filter(({ span }) => span === '5h').map(({ newest, only }) => ({
    only,
    last: windowsOf(store.planReadings.of(adapter, newest.id, now - 60 * day), 5 * hour).slice(0, mostWindows).reverse()
      .map(({ to, readings }) => ({ to, share: Math.max(...readings.map(({ share }) => share)) })),
  }));
  return { meters, windows: windows.filter(({ last }) => last.length > 0) };
}
