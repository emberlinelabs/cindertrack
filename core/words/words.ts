import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { firstOf, languageOf } from '../../protocol/languages.ts';
import { saidIn, type Said } from '../../protocol/said.ts';
import { readerOf, type KeyOf, type Reader, type Texts } from '../../protocol/words.ts';
import { wordsOf } from '../programs.ts';
import type { Store } from '../store/open.ts';

/** What the core itself says to a person: rings, questions, notes. A row stays in the language of the moment it was written. What an agent or a program reads is English and stands where it is sent. */
export type CoreKey = KeyOf<typeof import('./en.json')>;
export type Say = Reader<CoreKey>;

const fileOf = (tag: string, part: 'core' | 'protocol' = 'core') => path.join(wordsOf(part), `${languageOf(tag) ?? 'en'}.json`);
const textsIn = (file: string): Texts => JSON.parse(readFileSync(file, 'utf8'));
const english = textsIn(fileOf('en'));
const readers = new Map<string, Say>();

/** `tag`: as a person or a browser names it. */
export function wordsIn(tag: string): Say {
  const known = readers.get(tag) ?? readerOf<CoreKey>(tag, existsSync(fileOf(tag)) ? textsIn(fileOf(tag)) : null, english);
  readers.set(tag, known);
  return known;
}

/** For numbers and times beside the words: a language without a file speaks English, so its dates are English too. */
export const tagOf = (tag: string): string => (languageOf(tag) && existsSync(fileOf(tag)) ? tag : 'en');

const retellers = new Map<string, Said>();
/** What stands in English in the code of an agent's adapter or of the core, for a sentence of `wordsIn`. */
export function saidFor(tag: string): Said {
  const language = languageOf(tag) ?? 'en';
  const file = fileOf(tag, 'protocol');
  if (language === 'en' || !existsSync(file)) return (text) => text;
  const plain = textsIn(fileOf('en', 'protocol'));
  const known = retellers.get(tag) ?? saidIn(plain, readerOf<string>(tag, textsIn(file), plain));
  retellers.set(tag, known);
  return known;
}

export const shareIn = (tag: string, share: number): string => new Intl.NumberFormat(tagOf(tag), { style: 'percent', maximumFractionDigits: 1 }).format(share);

/** Where the browser that came last is remembered: with "as the browser" chosen, that is how a person's language is known here. */
const heardAs = 'browser-language';

/** The person's language: the one they chose, else the one of their browser. */
export function languageIn(get: (name: string) => unknown): string {
  const { language } = (get('push-manner') ?? {}) as { language?: string | null };
  return firstOf([language, get(heardAs)].filter((one) => typeof one === 'string'));
}

/** `header`: what a browser sends as `Accept-Language`, the most wanted first. */
export function hearLanguage(settings: Pick<Store['settings'], 'get' | 'set'>, header: string | undefined): void {
  const heard = (header ?? '').split(',').map((one) => one.split(';')[0]!.trim()).find((one) => languageOf(one) !== null);
  if (heard && settings.get('all', heardAs) !== heard) settings.set('all', heardAs, heard);
}
