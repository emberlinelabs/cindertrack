import { isFields } from './values.ts';

export interface Series {
  name: string;
  /** One for each place along the axis; null where nothing is known. */
  values: (number | null)[];
}
/** What a chart draws. `name`: the places along the axis are words; `time`: moments in milliseconds. */
export interface Plot {
  kind: 'number' | 'time' | 'name';
  xs: (number | string)[];
  series: Series[];
  /** Out of an axis in numbers the values follow each other. */
  xName: string;
}

const xNames = ['x', 'at', 't', 'time', 'date', 'day', 'month', 'year', 'name', 'label'];
const numberOf = (value: unknown): number | null => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
};
const isoDate = /^\d{4}-\d\d(?:-\d\d(?:[T ]\d\d:\d\d.*)?)?$/;

/** Rows as an agent or a command gives them: numbers, lists `[x, a, b]` or objects. Which of them runs along the axis is told by `x` or found by its name. */
export function plotOf(points: unknown, { as, x, y }: { as: string; x?: string | undefined; y?: string[] | undefined }): Plot {
  const rows = Array.isArray(points) ? points : [];
  const first = rows.find((row) => row !== null && row !== undefined);
  if (!isFields(first) && !Array.isArray(first)) return finish(as, rows.map((_, index) => index + 1), [{ name: '', values: rows.map(numberOf) }], '');
  if (Array.isArray(first)) {
    const from = first.length > 1 ? 1 : 0;
    const xs = rows.map((row, index) => (from ? row?.[0] : index + 1));
    return finish(as, xs, first.slice(from).map((_, column) => ({ name: y?.[column] ?? (first.length > 2 ? String(column + 1) : ''), values: rows.map((row) => numberOf(row?.[column + from])) })), x ?? '');
  }
  const keys = [...new Set(rows.slice(0, 100).flatMap((row) => (isFields(row) ? Object.keys(row) : [])))];
  const isNumbers = (key: string) => rows.some((row) => numberOf(row?.[key]) !== null) && rows.every((row) => row?.[key] === undefined || row?.[key] === null || typeof row[key] === 'number');
  const along = x ?? keys.find((key) => xNames.includes(key.toLowerCase()) && !y?.includes(key)) ?? keys.find((key) => !isNumbers(key) && !y?.includes(key));
  const names = y ?? keys.filter((key) => key !== along && isNumbers(key));
  return finish(as, rows.map((row, index) => (along === undefined ? index + 1 : row?.[along])), names.map((name) => ({ name, values: rows.map((row) => numberOf(row?.[name])) })), along ?? '');
}

function finish(as: string, given: unknown[], series: Series[], xName: string): Plot {
  const isTime = given.length > 0 && (given.every((x) => typeof x === 'string' && isoDate.test(x) && !Number.isNaN(momentOf(x))) || (/^(?:at|t|time|date|day|x)$/i.test(xName) && given.every((x) => typeof x === 'number' && x > 9e11 && x < 5e12)));
  const isNumber = !isTime && given.every((x) => typeof x === 'number' && Number.isFinite(x));
  const kind = isTime ? 'time' : isNumber ? 'number' : 'name';
  const xs = given.map((x) => (isTime ? momentOf(x) : isNumber ? (x as number) : String(x ?? '')));
  // A line goes from left to right, in whatever order its points came.
  if ((as !== 'line' && as !== 'area') || kind === 'name' || xs.every((x, index) => index === 0 || xs[index - 1]! <= x)) return { kind, xs, series, xName };
  const order = xs.map((_, index) => index).sort((a, b) => (xs[a] as number) - (xs[b] as number));
  return { kind, xs: order.map((index) => xs[index]!), series: series.map((one) => ({ ...one, values: order.map((index) => one.values[index]!) })), xName };
}

/** A day alone is that day here, not in Greenwich. */
const momentOf = (x: unknown) => (typeof x === 'number' ? x : new Date(/^\d{4}-\d\d$/.test(String(x)) ? `${x}-01T00:00` : /T| /.test(String(x)) ? String(x) : `${x}T00:00`).getTime());

/** Round numbers from under the lowest to over the highest, about `count` of them. */
export function ticksOf(low: number, high: number, count: number): number[] {
  if (low === high) [low, high] = low === 0 ? [0, 1] : [Math.min(low, 0), Math.max(high, 0)];
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((one) => one * power).find((one) => one >= rough * 0.999)!;
  const from = Math.floor(low / step + 1e-9);
  const to = Math.ceil(high / step - 1e-9);
  return Array.from({ length: to - from + 1 }, (_, index) => Number(((from + index) * step).toPrecision(12)));
}

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;
const spans = [second, 5 * second, 15 * second, 30 * second, minute, 5 * minute, 15 * minute, 30 * minute, hour, 3 * hour, 6 * hour, 12 * hour, day, 2 * day, 7 * day, 14 * day, 30 * day, 91 * day, 182 * day, 365 * day];

/** Moments a clock or a calendar names, about `count` of them, and how each is written. */
export function timeTicks(from: number, to: number, count: number): { at: number[]; look: Intl.DateTimeFormatOptions } {
  const span = spans.find((one) => (to - from) / one <= count + 0.5) ?? (to - from) / count;
  const offset = new Date(from).getTimezoneOffset() * minute;
  const start = Math.ceil((from - offset) / span) * span + offset;
  const at = Array.from({ length: Math.max(0, Math.floor((to - start) / span) + 1) }, (_, index) => start + index * span);
  const look: Intl.DateTimeFormatOptions = span < minute ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : span < day ? { hour: '2-digit', minute: '2-digit' } : span < 91 * day ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' };
  return { at: at.length > 0 ? at : [from], look };
}
