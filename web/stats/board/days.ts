import type { Activity } from '../../../protocol/stats.ts';
import { dateOf, daysAfter } from '../periods.ts';

export interface Cell { day: string; time: number; /** 0: nothing; 4: as much as on the busiest. */ level: number; row: number; column: number }

/** Every one of these days with its place: a column is a week, its first row a Monday. */
export function cellsOf({ from, to, days }: Activity): Cell[] {
  const times = new Map(days.map(({ day, time }) => [day, time]));
  const most = Math.max(...times.values(), 0);
  const cells: Cell[] = [];
  const first = (dateOf(from).getDay() + 6) % 7;
  for (let day = from, at = first; day <= to; day = daysAfter(day, 1), at++) {
    const time = times.get(day) ?? 0;
    cells.push({ day, time, level: time === 0 ? 0 : Math.max(1, Math.ceil((time / most) * 4)), row: at % 7, column: Math.floor(at / 7) });
  }
  return cells;
}

/** Days in a row on which an agent worked: up to now, and the most there were. A day that has only begun breaks nothing. */
export function streakOf(cells: Cell[]): { now: number; longest: number } {
  let [run, longest] = [0, 0];
  for (const { level } of cells) longest = Math.max(longest, (run = level > 0 ? run + 1 : 0));
  const isOpen = cells.at(-1)?.level === 0;
  const now = isOpen ? cells.slice(0, -1).reverse().findIndex(({ level }) => level === 0) : run;
  return { now: now < 0 ? cells.length - 1 : now, longest };
}
