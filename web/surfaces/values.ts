import { read } from '../live/pointers.ts';
import { forBrowser } from '../live/key.ts';

/** The entry of a list a repeated part stands for: its place in the data, and which one it is. At the top `at` is empty. */
export interface Spot {
  at: string;
  index: number;
}

type Fields = Record<string, unknown>;
export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The place a path names. One without a stroke before it lies in the entry; "." is the entry. */
export const placeOf = (path: string, { at }: Spot): string => (path.startsWith('/') ? path : path === '.' ? at : `${at}/${path}`);

const bound = new WeakMap<object, boolean>();
/** Whether something in it comes from the data or has to be worked out. */
function isBound(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  let is = bound.get(value);
  if (is === undefined) bound.set(value, (is = '@path' in value || '@call' in value || Object.values(value).some(isBound)));
  return is;
}

/** What a value of a drawing is now: itself, what stands in the data, or what a function makes of that. */
export function valueOf(value: unknown, data: unknown, spot: Spot): unknown {
  if (!isBound(value)) return value;
  if (Array.isArray(value)) return value.map((one) => valueOf(one, data, spot));
  const its = value as Fields;
  if (typeof its['@path'] === 'string') return its['@path'] === '.' && spot.at === '' ? data : read(data, placeOf(its['@path'], spot));
  if ('@call' in its) return called(String(its['@call']), isFields(its.args) ? its.args : {}, data, spot);
  return Object.fromEntries(Object.entries(its).map(([name, one]) => [name, valueOf(one, data, spot)]));
}

/** The functions of A2UI's basic catalogue that give a value. `openUrl` and `run` are acts of a button. */
function called(name: string, args: Fields, data: unknown, spot: Spot): unknown {
  const of = (key: string) => valueOf(args[key], data, spot);
  const value = of('value');
  const inside = (size: number) => size >= Number(of('min') ?? -Infinity) && size <= Number(of('max') ?? Infinity);
  const values = () => (of('values') as unknown[] | undefined) ?? [];
  switch (name) {
    case '@index': return spot.index + Number(of('offset') ?? 0);
    case 'required': return value !== undefined && value !== null && value !== '' && value !== false && !(Array.isArray(value) && value.length === 0);
    case 'regex': return fits(String(value ?? ''), String(of('pattern') ?? ''));
    case 'length': return inside(Array.isArray(value) ? value.length : String(value ?? '').length);
    case 'numeric': return value !== '' && value !== null && Number.isFinite(Number(value)) && inside(Number(value));
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? ''));
    case 'and': return values().every(Boolean);
    case 'or': return values().some(Boolean);
    case 'not': return !value;
    case 'formatString': return filled(String(value ?? ''), data, spot);
    case 'formatNumber': return written(value, { ...digits(of('decimals')), useGrouping: of('grouping') !== false });
    case 'formatCurrency': return written(value, { style: 'currency', currency: String(of('currency') ?? 'USD'), ...digits(of('decimals')), useGrouping: of('grouping') !== false });
    case 'formatDate': return dated(value, String(of('format') ?? ''));
    case 'pluralize': return of(value === 0 && args.zero !== undefined ? 'zero' : new Intl.PluralRules(language()).select(Number(value))) ?? of('other') ?? '';
    default: return undefined;
  }
}

/** shortcut: a pattern that repeats what repeats could hold the page for minutes, so it is not asked; a matcher of our own when agents need such ones. */
function fits(text: string, pattern: string): boolean {
  if (text.length > 1000 || /[*+}][^()]*\)[*+{]|\|[^)]*\)[*+{]/.test(pattern)) return true;
  try {
    return new RegExp(pattern, 'u').test(text);
  } catch {
    return true;
  }
}

/** `${/path}`, `${name}` and `${formatDate(value: ${/at}, format: 'HH:mm')}` in a text; `\${` is only a sign. */
function filled(text: string, data: unknown, spot: Spot): string {
  let made = '';
  for (let at = 0; at < text.length; ) {
    if (text.startsWith('\\${', at)) {
      made += '${';
      at += 3;
    } else if (text.startsWith('${', at)) {
      const end = endOf(text, at);
      made += asText(expressed(text.slice(at + 2, end), data, spot));
      at = end + 1;
    } else made += text[at++];
  }
  return made;
}

/** Where the brace that opens at `from` closes; quotes hide what is in them. */
function endOf(text: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let at = from + 1; at < text.length; at++) {
    const sign = text[at]!;
    if (quote) quote = sign === quote ? '' : quote;
    else if ((sign === "'" || sign === '"') && depth > 0 && text.slice(from, at).includes('(')) quote = sign;
    else if (sign === '{') depth++;
    else if (sign === '}' && --depth === 0) return at;
  }
  return text.length;
}

function expressed(given: string, data: unknown, spot: Spot): unknown {
  const text = given.trim();
  if (text.startsWith('${')) return expressed(text.slice(2, endOf(text, 0)), data, spot);
  if (/^(['"]).*\1$/s.test(text)) return text.slice(1, -1);
  if (/^(?:-?\d+(?:\.\d+)?|true|false|null)$/.test(text)) return JSON.parse(text);
  const [, name, inside] = text.match(/^(@?\w+)\((.*)\)$/s) ?? [];
  if (name === undefined) return valueOf({ '@path': text }, data, spot);
  const args = partsOf(inside!).map((part): [string, unknown] => [part.slice(0, part.indexOf(':')).trim(), expressed(part.slice(part.indexOf(':') + 1), data, spot)]);
  return called(name, Object.fromEntries(args), data, spot);
}

/** What stands between the commas that are in no quotes, braces or brackets. */
function partsOf(text: string): string[] {
  const parts = [''];
  let [depth, quote] = [0, ''];
  for (const sign of text) {
    if (quote) quote = sign === quote ? '' : quote;
    else if (sign === "'" || sign === '"') quote = sign;
    else if ('{('.includes(sign)) depth++;
    else if ('})'.includes(sign)) depth--;
    if (sign === ',' && depth === 0 && !quote) parts.push('');
    else parts[parts.length - 1] += sign;
  }
  return parts.filter((part) => part.includes(':'));
}

/** The language of the page; `setLanguage` has checked it. */
export const language = (): string => document.documentElement.lang || 'en';

const digits = (decimals: unknown) => (decimals === undefined ? {} : { minimumFractionDigits: clamped(decimals), maximumFractionDigits: clamped(decimals) });
const clamped = (value: unknown) => Math.min(20, Math.max(0, Math.round(Number(value) || 0)));

const formats = new Map<string, Intl.NumberFormat>();
function written(value: unknown, options: Intl.NumberFormatOptions): string {
  const known = Number(value);
  if (value === '' || value === null || value === undefined || Number.isNaN(known)) return asText(value);
  const key = `${language()} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  try {
    if (!format) formats.set(key, (format = new Intl.NumberFormat(language(), options)));
  } catch {
    // A currency nobody knows.
    return asText(value);
  }
  return format.format(known);
}

/** A number of the data as it is, to the last place, in the signs of the language. A year keeps its four digits together. */
export const exact = (value: number): string => written(value, { maximumFractionDigits: 6, useGrouping: 'min2' });
/** On an axis: 10,000 and more in a few letters, as `short` in `words/words.ts`. */
export const brief = (value: number): string => (Math.abs(value) < 10_000 ? exact(value) : written(value, { notation: 'compact', compactDisplay: language() === 'vi' ? 'long' : 'short', maximumFractionDigits: 1 }));

/** For reading. A number in a text may be a port or a year, so nothing is put between its digits. */
export function asText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') return written(value, { maximumFractionDigits: 6, useGrouping: false });
  return typeof value === 'string' ? value : JSON.stringify(value);
}

type Look = Intl.DateTimeFormatOptions;
/** Of the date patterns of Unicode what A2UI names: by their letters, longest first. */
const tokens: Record<string, Look> = {
  yyyy: { year: 'numeric' }, yy: { year: '2-digit' }, y: { year: 'numeric' }, MMMM: { month: 'long' }, MMM: { month: 'short' }, MM: { month: '2-digit' }, M: { month: 'numeric' },
  dd: { day: '2-digit' }, d: { day: 'numeric' }, EEEE: { weekday: 'long' }, E: { weekday: 'short' },
};
function dated(value: unknown, pattern: string): string {
  const at = typeof value === 'number' ? new Date(value) : new Date(/^\d{4}-\d\d-\d\d$/.test(String(value)) ? `${value}T00:00` : String(value ?? ''));
  if (Number.isNaN(at.getTime())) return asText(value);
  if (!pattern) return new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }).format(at);
  const [hours, two] = [at.getHours(), (part: number) => String(part).padStart(2, '0')];
  const clock: Record<string, string> = {
    HH: two(hours), H: String(hours), hh: two(hours % 12 || 12), h: String(hours % 12 || 12), mm: two(at.getMinutes()), m: String(at.getMinutes()), ss: two(at.getSeconds()), s: String(at.getSeconds()),
    a: new Intl.DateTimeFormat(language(), { hour: 'numeric', hour12: true }).formatToParts(at).find(({ type }) => type === 'dayPeriod')?.value ?? '',
  };
  return pattern.replaceAll(/'([^']*)'|(y+|M+|d+|E+|H+|h+|m+|s+|a)/g, (whole, quoted: string | undefined, token: string) =>
    quoted !== undefined ? quoted || "'" : (clock[token] ?? (tokens[token] ? new Intl.DateTimeFormat(language(), tokens[token]).format(at) : whole)),
  );
}

/** The first check of a part that does not hold, as a sentence for the person. */
export function faultOf(checks: unknown, data: unknown, spot: Spot): string | null {
  if (!Array.isArray(checks)) return null;
  const broken = checks.find((check) => isFields(check) && !valueOf(check.condition, data, spot));
  return broken ? asText(valueOf(broken.message, data, spot)) : null;
}

/** An address out of a drawing. Of the core's own only pictures of surfaces are opened by it, whatever stands in the data. */
export function asPicture(value: unknown): string {
  const text = asText(value);
  const url = URL.parse(text, location.href);
  return url?.origin === location.origin && url.pathname.startsWith('/api/surfaces/') ? forBrowser(text) : text;
}
