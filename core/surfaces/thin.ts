import { isFields } from './pointers.ts';

/** So many points a chart on a screen gets at most. */
export const mostPoints = 5000;

const mostColumns = 20;

/** The numbers of a row that a chart may draw. The place along the axis is not among them, where it can be told. */
function columnsOf(row: unknown, x: string | undefined): ((row: any) => unknown)[] {
  if (typeof row === 'number') return [(one) => one];
  if (Array.isArray(row)) return row.slice(0, mostColumns).map((_, index) => (one: any) => one?.[index]).slice(row.length > 1 ? 1 : 0);
  if (!isFields(row)) return [];
  return Object.keys(row)
    .filter((name) => name !== x && typeof row[name] === 'number')
    .slice(0, mostColumns)
    .map((name) => (one: any) => one?.[name]);
}

/** Fewer points with the same peaks: of each stretch the lowest and the highest one of every line stay, in their order. */
export function thin(rows: readonly unknown[], x?: string): readonly unknown[] {
  if (rows.length <= mostPoints) return rows;
  const columns = columnsOf(rows[0], x);
  const stretches = Math.floor((mostPoints - 2) / (2 * Math.max(columns.length, 1)));
  const size = rows.length / stretches;
  const kept = new Set([0, rows.length - 1]);
  for (let stretch = 0; stretch < stretches; stretch++) {
    const from = Math.floor(stretch * size);
    const to = Math.floor((stretch + 1) * size);
    if (columns.length === 0) kept.add(from);
    for (const valueOf of columns) {
      let [low, high] = [-1, -1];
      let [lowest, highest] = [Infinity, -Infinity];
      for (let index = from; index < to; index++) {
        const value = valueOf(rows[index]);
        if (typeof value !== 'number') continue;
        if (value < lowest) [low, lowest] = [index, value];
        if (value > highest) [high, highest] = [index, value];
      }
      if (low >= 0) kept.add(low).add(high);
    }
  }
  return [...kept].sort((a, b) => a - b).map((index) => rows[index]);
}
