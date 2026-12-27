import { directionOf, firstOf, languageOf } from '../../protocol/languages.ts';
import { readerOf, type KeyOf, type Texts, type Values } from '../../protocol/words.ts';
import type { Said } from '../../protocol/said.ts';
import { untilThere } from '../live/until-there.ts';
import type en from './en.json';
import { loadSaid } from './said.ts';

/** The key of every text: `goal.ready` for a plain one and for one with plural forms. */
export type WordKey = KeyOf<typeof en>;

/** `./<language>.json` as `texts-apart.mjs` cuts it: what the first page says, what the talk says besides, and all the rest. Nothing is missing in any. */
const files = [
  import.meta.glob<Texts>('./*.json', { import: 'default', query: '?part=0' }),
  import.meta.glob<Texts>('./*.json', { import: 'default', query: '?part=1' }),
  import.meta.glob<Texts>('./*.json', { import: 'default', query: '?part=2' }),
];
export type Part = 0 | 1 | 2;

let tag = 'en';
let read: (key: WordKey, values?: Values) => string = (key) => key;
let retell: Said = (text) => text;
let asked = 0;
let formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.ListFormat>();
/** The parts somebody has wanted are there in every language from then on. */
let wanted: Part = 0;
let there: { language: string; parts: Texts[] } = { language: '', parts: [] };
let coming: Promise<void> = Promise.resolve();

function joined(one: Texts, other: Texts): Texts {
  const both: Record<string, string | Texts> = { ...one };
  for (const [name, value] of Object.entries(other)) {
    const known = both[name];
    both[name] = typeof known === 'object' && typeof value === 'object' ? joined(known, value) : value;
  }
  return both;
}
const partOf = (language: string, part: number) => untilThere(files[part]![`./${language}.json`]!);

/** A tag as a browser names it (`vi`, `en-GB`, `zh-HK`). Whoever draws has to draw anew when it is there. */
export function setLanguage(asks: string): Promise<void> {
  const mine = ++asked;
  const known = languageOf(asks);
  const hasFile = known !== null && `./${known}.json` in files[0]!;
  // Without a file all is English, dates too: "3 tests passed vor 2 Minuten" is no language.
  const [language, next] = hasFile ? [known, asks] : ['en', 'en'];
  coming = (async () => {
    const parts: Texts[] = [];
    // What is wanted may become more while a part is on its way.
    while (parts.length <= wanted) parts.push(...(await Promise.all(Array.from({ length: wanted + 1 - parts.length }, (_, at) => partOf(language, parts.length + at)))));
    const said = wanted > 0 ? await loadSaid(language, next) : (text: string) => text;
    if (mine !== asked) return;
    [tag, there, formats, retell] = [next, { language, parts }, new Map(), said];
    read = readerOf<WordKey>(tag, parts.reduce(joined), {});
    Object.assign(document.documentElement, { lang: tag, dir: directionOf(tag) });
  })();
  return coming;
}

/** Fetches the texts up to this part, for what is loaded only when it is wanted (`frame/late.ts`); from 1 on also what the core says (`said`). */
export async function wantWords(part: Part): Promise<void> {
  wanted = Math.max(wanted, part) as Part;
  await coming;
  const { language, parts } = there;
  if (language === '' || parts.length > part) return;
  const [telling, ...more] = await Promise.all([parts.length === 1 ? loadSaid(language, tag) : null, ...Array.from({ length: part + 1 - parts.length }, (_, at) => partOf(language, parts.length + at))]);
  // Another language was chosen meanwhile, and has it, or somebody else has brought it.
  if (there.language !== language || there.parts.length > part) return wantWords(part);
  retell = telling ?? retell;
  there = { language, parts: [...there.parts, ...more.slice(there.parts.length - parts.length)] };
  read = readerOf<WordKey>(tag, there.parts.reduce(joined), {});
}

/** What the browser of this person asks for. */
export const askedByBrowser = (): string => firstOf(navigator.languages ?? [navigator.language]);

/** The tag all formats go by: words, numbers, dates and the order of names belong together. */
export const languageNow = (): string => tag;

/** Numbers among the values are written as the language writes them, lists as "a, b and c"; `count` chooses the plural form. */
export const t = (key: WordKey, values?: Values): string => read(key, values);

/** What the core or an agent's adapter says in English (a refusal, a trouble, a notice), in the language of the person. */
export const said = (text: string): string => retell(text)
  // The core writes a time as programs do. Whose clock and which language it is told in is known only here.
  .replaceAll(/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, (at) => moment(Date.parse(at)));

function kept<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.ListFormat>(kind: string, options: object, make: () => T): T {
  const name = kind + JSON.stringify(options);
  const known = formats.get(name) ?? make();
  formats.set(name, known);
  return known as T;
}
const inNumber = (value: number, options: Intl.NumberFormatOptions = {}) => kept('number', options, () => new Intl.NumberFormat(tag, { maximumFractionDigits: 1, ...options })).format(value);
/** In a few letters, for tables and axes: "1.1M". What Vietnamese has for it, "Tr" and "N", hardly anybody reads. */
export const short = (value: number): string => inNumber(value, { notation: 'compact', compactDisplay: tag === 'vi' ? 'long' : 'short' });
/** A day or a time, in the language of the words. */
export const dated = (at: number | Date, options: Intl.DateTimeFormatOptions): string => kept('date', options, () => new Intl.DateTimeFormat(tag, options)).format(at);
const relative = (value: number, unit: Intl.RelativeTimeFormatUnit, numeric: 'auto' | 'always' = 'auto') =>
  // It stands in a line, so without the capital some languages give it.
  lowerFirst(kept('relative', { numeric }, () => new Intl.RelativeTimeFormat(tag, { numeric })).format(value, unit));

/** "a, b and c", for names in a sentence. */
export const list = (names: readonly string[]): string => kept('list', {}, () => new Intl.ListFormat(tag, { type: 'conjunction' })).format(names);
/** "a, b, c", for facts beside each other; what is not there is left out. */
export const facts = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(t('state.comma'));
/** What a text says before and after its hole: the word order is the language's own, and the thing itself is drawn in its own way. */
export function around(key: WordKey, hole: string): [before: string, after: string] {
  const [before = '', after = ''] = t(key).split(`{${hole}}`);
  return [before, after];
}
/** "Fable reviewed it: 2 faults". */
export const withMore = (what: string, more: string): string => t('state.with', { what, more });
/** The first letter small, for a sentence of ours that stands within a line. */
export const lowerFirst = (text: string): string => text.replace(/^\p{L}/u, (letter) => letter.toLocaleLowerCase(tag));
/** The first letter large, for words that begin a line. */
export const upperFirst = (text: string): string => text.replace(/^\p{L}/u, (letter) => letter.toLocaleUpperCase(tag));

export const number = (value: number): string => inNumber(value);
/** From 0 to 1. */
export const share = (value: number): string => inNumber(value, { style: 'percent' });

/** What something takes on disk. */
export const megabytes = (bytes: number): string =>
  inNumber(bytes / 1e6, { style: 'unit', unit: 'megabyte', unitDisplay: 'short', maximumFractionDigits: bytes < 1e7 ? 1 : 0 });

const units = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1000]] as const;
type Unit = (typeof units)[number][0];
const unit = (value: number, name: Unit) => inNumber(value, { style: 'unit', unit: name, unitDisplay: 'short' });

/** For something that goes on or is about to end: minutes without seconds, hours with minutes, days with hours. */
export function duration(milliseconds: number): string {
  const index = units.findIndex(([, size]) => milliseconds >= size);
  // Some languages would spell "ms" out.
  if (index < 0) return `${number(Math.max(0, milliseconds))}\u00a0ms`;
  const [name, size] = units[index]!;
  const whole = unit(Math.floor(milliseconds / size), name);
  const [smaller, step] = units[index + 1] ?? units[index]!;
  const rest = Math.floor((milliseconds % size) / step);
  return rest > 0 && (name === 'day' || name === 'hour') ? `${whole} ${unit(rest, smaller)}` : whole;
}

/** For something that is over: minutes with seconds up to ten, then whole minutes up to 100. */
export function took(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  // Nobody needs it closer, and nobody reads "534 ms".
  if (milliseconds < 1000) return t('state.under', { time: unit(1, 'second') });
  if (seconds < 60 || seconds >= 6000) return duration(seconds * 1000);
  // Nor the seconds of what took longer than ten minutes.
  if (seconds >= 600 || seconds % 60 === 0) return unit(Math.round(seconds / 60), 'minute');
  return `${unit(Math.floor(seconds / 60), 'minute')} ${unit(seconds % 60, 'second')}`;
}

/** A moment, with its day only when that is not today. */
export function moment(at: number, now = Date.now()): string {
  const [then, today] = [new Date(at), new Date(now)];
  const isThisYear = then.getFullYear() === today.getFullYear();
  const day = then.toDateString() === today.toDateString() ? {} : ({ day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }) } as const);
  return dated(then, { hour: '2-digit', minute: '2-digit', ...day });
}

/** How long ago, in one unit: "yesterday", "2 days ago". */
export function ago(at: number, now = Date.now()): string {
  const [name, size] = units.find(([, size]) => now - at >= size) ?? units[3];
  return relative(-Math.floor((now - at) / size), name);
}
/** How long still, in one unit: "in 4 days"; never "tomorrow", which 30 hours from now may not be. */
export function until(at: number, now: number): string {
  const [name, size] = units.slice(0, 3).find(([, size]) => at - now >= size) ?? units[2];
  return relative(Math.max(1, Math.round((at - now) / size)), name, 'always');
}
export const yesterday = (): string => relative(-1, 'day');
