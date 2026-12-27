import type { Sum } from '../../../protocol/stats.ts';
import { duration, number, share, short, t } from '../../words/words.ts';
import { moneyOf, tokensOf } from '../numbers.ts';

/** What the board tells of anything: each has its own colour wherever it is drawn (`board.css`). */
export type Measure = 'time' | 'price' | 'tokens' | 'turns' | 'chats';
type Used = Pick<Sum, 'time' | 'price' | 'turns' | 'input' | 'cacheRead' | 'cacheWritten' | 'output'>;

/** Null: nobody can say. */
export function valueOf(measure: Exclude<Measure, 'chats'>, sum: Used): number | null {
  return measure === 'tokens' ? tokensOf(sum) : sum[measure];
}

export function textOf(measure: Measure, value: number | null): string {
  if (value === null) return '–';
  switch (measure) {
    case 'time': return value === 0 ? '0' : duration(value);
    case 'price': return moneyOf(value);
    // A turn takes some: with none its agent has not said how many.
    case 'tokens': return value === 0 ? '–' : short(value);
    default: return number(value);
  }
}

/** "+12 %": how much more or less than before; null: there was nothing to compare it with. */
export function changeOf(now: number | null, before: number | null | undefined): string | null {
  if (now === null || !before) return null;
  const change = Math.round((now / before - 1) * 100) / 100;
  return `${change > 0 ? '+' : change < 0 ? '−' : ''}${share(Math.abs(change))}`;
}
export const comparedWith = (change: string | null, days: number): string | null => change && t('stats.change', { change, count: days });

const minute = 60_000;
const timeSteps = [1, 2, 5, 10, 20, 30, 60, 120, 240, 360, 480, 720, 1440].map((minutes) => minutes * minute);
/** The round number an axis ends at: not less than the most that stands on it, and half of it is round too. */
export function topOf(measure: Measure, most: number): number {
  if (most <= 0) return 1;
  if (measure === 'time' && most <= timeSteps.at(-1)!) return timeSteps.find((step) => step >= most)!;
  if (measure === 'time') return Math.ceil(most / (2 * 1440 * minute)) * 2 * 1440 * minute;
  const size = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 4, 6, 8, 10].find((step) => step * size >= most)! * size;
}

/**
 * A curve through these points, in a field of 100 by 100, that never rises over or falls under what stands beside it: a day without work stays at nothing.
 * (Monotone cubic, after Fritsch and Carlson, with equal steps.)
 */
export function curveOf(values: number[], top: number): string {
  const y = values.map((value) => 100 - (value / top) * 100);
  const step = 100 / Math.max(1, values.length - 1);
  if (y.length < 2) return `M0 ${y[0] ?? 100}H100`;
  const slopes = y.slice(1).map((one, at) => (one - y[at]!) / step);
  const lean = y.map((_, at) => {
    const [before, after] = [slopes[at - 1], slopes[at]];
    if (before === undefined || after === undefined) return before ?? after!;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  const text = (value: number) => Number(value.toFixed(2));
  return `M0 ${text(y[0]!)}${y.slice(1).map((one, at) => `C${text((at + 1 / 3) * step)} ${text(y[at]! + (lean[at]! * step) / 3)} ${text((at + 2 / 3) * step)} ${text(one - (lean[at + 1]! * step) / 3)} ${text((at + 1) * step)} ${text(one)}`).join('')}`;
}
