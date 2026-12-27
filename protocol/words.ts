import { directionOf, languageOf } from './languages.ts';

/** A file of texts: groups in groups, and at the end a text, or one text for each plural form (`{ one, other }`). */
export type Texts = { readonly [name: string]: string | Texts };
/** The key of every text: `goal.ready` for a plain one and for one with plural forms. */
export type KeyOf<T> = { [K in keyof T & string]: T[K] extends string | { other: string } ? K : `${K}.${KeyOf<T[K]>}` }[keyof T & string];
/** What stands in the holes. A number is written as the language writes it, a list becomes "a, b and c"; `count` chooses the plural form. */
export type Values = Record<string, string | number | readonly string[]>;
/** `language`: a tag, such as `vi` or `en-GB`. A text it lacks is read in English, by the plural of English. */
export type Reader<Key extends string> = (key: Key, values?: Values) => string;

export function findText(texts: Texts, key: string): string | Texts | undefined {
  let at: string | Texts | undefined = texts;
  for (const name of key.split('.')) at = typeof at === 'object' ? at[name] : undefined;
  return at;
}

const rightToLeft = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;

/** One reader for the web and the core. `own` null: this language has no file yet. */
export function readerOf<Key extends string>(language: string, own: Texts | null, english: Texts): Reader<Key> {
  const tag = own ? language : 'en';
  // The plurals are those of the file, not of the region asked for: `pt-PT` counts other than `pt-BR`.
  const rules = new Intl.PluralRules(own ? languageOf(tag)! : 'en');
  const englishRules = own ? new Intl.PluralRules('en') : rules;
  const numbers = new Intl.NumberFormat(tag, { maximumFractionDigits: 1 });
  const lists = new Intl.ListFormat(tag, { type: 'conjunction' });
  const isTurned = directionOf(tag) === 'rtl';

  return (key, values = {}) => {
    const mine = own ? findText(own, key) : undefined;
    const found = mine ?? findText(english, key);
    if (found === undefined) return key;
    const text = typeof found === 'string' ? found : (found[(mine ? rules : englishRules).select(Number(values.count))] ?? found.other) as string;
    return text.replaceAll(/\{(\w+)\}/g, (hole, name: string, at: number) => {
      const value = values[name];
      if (value === undefined) return hole;
      if (typeof value === 'number') return numbers.format(value);
      const isAlone = /(?:^|\n)$/.test(text.slice(0, at)) && /^(?:$|\n)/.test(text.slice(at + hole.length));
      const wrap = (word: string) => (!isAlone && (isTurned || rightToLeft.test(word)) ? `\u2068${word}\u2069` : word);
      return typeof value === 'string' ? wrap(value) : lists.format(value.map(wrap));
    });
  };
}
