// Two languages nobody speaks, made from the English, to see what a screen does with them. They never lie in the product: `node tests/made-up.ts <copy of this repository>`
// writes them into a copy as `de` (40 % longer, with marks over and under the letters) and `he` (Hebrew letters, from right to left).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Texts } from '../protocol/words.ts';
import { filesOf, folders, formsNeeded, root } from './word-files.ts';

const marked: Record<string, string> = { a: 'ä', e: 'ê', i: 'ï', o: 'ö', u: 'ů', c: 'č', n: 'ñ', s: 'š', y: 'ý', A: 'Å', E: 'É', I: 'Î', O: 'Ø', U: 'Ü', C: 'Ç', S: 'Š' };
const hebrew = 'אבגדהוזחטיכלמנסעפצקרשתםןףץ';
/** Changes the letters and leaves the holes. */
const outsideHoles = (text: string, change: (part: string) => string) => text.split(/(\{\w+\})/).map((part, at) => (at % 2 ? part : change(part))).join('');

/** Longer by words, as German is, and one of them cannot be broken. */
export const longer = (text: string): string => {
  if (!/\p{L}/u.test(text.replaceAll(/\{\w+\}/g, ''))) return text;
  const wanted = Math.ceil(text.replaceAll(/\{\w+\}/g, '').length * 0.4);
  const more = 'längenzuwächse über'.repeat(Math.ceil(wanted / 19)).slice(0, wanted).trimEnd();
  const [, body = '', end = ''] = /^([^]*?)([.:?…]*)$/.exec(outsideHoles(text, (part) => part.replaceAll(/[a-zA-Z]/g, (letter) => marked[letter] ?? letter)))!;
  return `${body}${wanted > 3 ? ' ' : ''}${more}${end}`;
};
export const turned = (text: string): string => outsideHoles(text, (part) => part.replaceAll(/[a-zA-Z]/g, (letter) => hebrew[(letter.toLowerCase().charCodeAt(0) - 97) % hebrew.length]!));

export function madeUp(texts: Texts, language: string, change: (text: string) => string): Texts {
  return Object.fromEntries(Object.entries(texts).map(([name, value]) => {
    if (typeof value === 'string') return [name, change(value)];
    if (typeof value.other !== 'string') return [name, madeUp(value, language, change)];
    return [name, Object.fromEntries(formsNeeded(language).map((form) => [form, change((value[form] ?? value.other) as string)]))];
  }));
}

const copy = process.argv[1] === import.meta.filename && process.argv[2];
if (copy) {
  if (path.resolve(copy) === root) throw new Error('This is the product itself. Give a copy of it.');
  for (const folder of folders) for (const [language, change] of [['de', longer], ['he', turned]] as const) {
    mkdirSync(path.join(copy, folder), { recursive: true });
    writeFileSync(path.join(copy, folder, `${language}.json`), JSON.stringify(madeUp(filesOf(folder, 'en')!, language, change), null, 2));
  }
}
