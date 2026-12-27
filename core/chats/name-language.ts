import { languageOf } from '../../protocol/languages.ts';

/** Is a name in the language of the message? Told by letters and a few small words, without a model. In doubt it is: a right name must never be refused. */

const scripts = ['Latin', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Cyrillic', 'Hebrew', 'Arabic', 'Greek', 'Thai', 'Devanagari'].map((name) => ({ name, letter: new RegExp(`\\p{Script=${name}}`, 'u') }));
const japanese = ['Han', 'Hiragana', 'Katakana'];
const ofLanguage: Record<string, string[]> = { ja: japanese, zh: ['Han'], ko: ['Hangul'], ru: ['Cyrillic'], he: ['Hebrew'] };

/** Words that hardly a sentence does without and no other language here has, also not Vietnamese without its marks. */
const small: Record<string, string[]> = {
  en: ['the', 'and', 'with', 'from', 'this', 'when', 'for', 'into', 'does', 'should', 'please', 'your', 'how', 'what', 'why', 'which', 'are'],
  vi: ['và', 'của', 'không', 'được', 'để', 'này', 'lỗi', 'sửa', 'với', 'thêm', 'một'],
  de: ['und', 'für', 'nicht', 'eine', 'oder', 'beim', 'wird', 'auf'],
  fr: ['avec', 'dans', 'une', 'les'],
};
/** In a name these may be code: "Vòng lặp for". */
const alsoCode = new Set(['and', 'with', 'from', 'this', 'when', 'for', 'into', 'does']);

/** Letters that no other language here has. */
export const marked = /[ăđơư\u1ea0-\u1ef9]/;
/** A word of Vietnamese as it is without its marks. */
const syllable = /^(?:ngh?|[cgknpt]h|gi|qu|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(?:ch|n[gh]|[cmnpt])?$/;
/** A person writes it, not only the name of a dish. */
const isVietnamese = (prose: string): boolean => {
  const words = wordsOf(prose);
  const count = words.filter((word) => marked.test(word)).length;
  return count > 1 && count * 3 >= words.length;
};

/** What is left without code, addresses, files and names of things in code. */
export function proseOf(text: string): string {
  return text.normalize('NFC')
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ')
    // shortcut: a line of code that was pasted bare is known by its end or as an assignment; others count as English, as most of their words are.
    .replace(/^[\x20-\x7e\t]*(?:[;{}]|=>[\x20-\x7e\t]*)[ \t]*$|^[ \t]*(?:(?:const|let|var)[ \t]+)?[\w.]+[ \t]*=[ \t][\x20-\x7e\t]*$/gm, ' ')
    // Only the plain letters of it: Japanese stands beside a file's name without a space.
    .replace(/[\x21-\x7e]*(?:[\\/_@=<>{}$|]|\w\.\w|\w\(|[a-z][A-Z])[\x21-\x7e]*/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

export const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
const scriptsIn = (text: string) => scripts.filter(({ letter }) => letter.test(text)).map(({ name }) => name);
const hasWords = (prose: string) => /\p{L}{2}/u.test(prose);

/** Null: that cannot be told for sure. */
function knownIn(prose: string): string | null {
  const words = new Set(wordsOf(prose));
  const known = Object.keys(small).filter((tag) => small[tag]!.some((word) => words.has(word)));
  return known.length === 1 && small[known[0]!]!.filter((word) => words.has(word)).length > 1 ? known[0]! : null;
}

/** The last thing the model reads. `app`: the language of the app, for a message that has none. */
export function askedLanguage(message: string, app: string): string {
  const prose = proseOf(message);
  if (!hasWords(prose)) return `Write the name in ${new Intl.DisplayNames(['en'], { type: 'language' }).of(languageOf(app) ?? 'en')}.`;
  return `Write the name in the language of the person's message, whatever the language of the answer. The message begins: "${prose.slice(0, 80)}"`;
}

/** Why the name is not in the language of the message; null: nothing speaks against it. */
export function strangeIn(name: string, message: string, app: string): string | null {
  const prose = proseOf(message);
  const isBare = !hasWords(prose);
  const base = (languageOf(app) ?? 'en').split('-')[0]!;
  const said = isBare ? (ofLanguage[base] ?? ['Latin']) : scriptsIn(prose);
  const known = new Set([...scriptsIn(message), ...said]);
  // Kana without kanji in a message is Japanese all the same, and so are kanji alone where the app speaks Japanese.
  if (known.has('Hiragana') || known.has('Katakana') || (known.has('Han') && base === 'ja')) for (const one of japanese) known.add(one);
  const has = scriptsIn(name);
  const other = has.find((one) => one !== 'Latin' && !known.has(one));
  if (other) return `it is written in ${other} letters, which the message does not use`;

  const inMessage = message.normalize('NFC').toLowerCase();
  const strange = wordsOf(proseOf(name)).filter((word) => word.length > 1 && !inMessage.includes(word));
  // One word in small letters may be the name of a program; two are a sentence.
  const isLatin = said.every((one) => one === 'Latin') || (prose.match(/(?<![\p{L}\p{N}])[a-z]{2,}(?![\p{L}\p{N}])/gu) ?? []).length > 1;
  if (!isLatin && !has.some((one) => one !== 'Latin') && strange.length > 0) return `it has only Latin letters, and the message is written in ${said.find((one) => one !== 'Latin')}`;

  // Some may be words of the trade: "Login Safari", "Thay logo trang web".
  const foreign = strange.filter((word) => !syllable.test(word)).length;
  if (isVietnamese(prose) && /^[\x20-\x7e]*$/.test(name) && foreign > 1 && foreign * 2 > strange.length) return 'it is in another language than the message';

  const own = isBare ? base : knownIn(prose);
  if (!own || !small[own] || wordsOf(name).some((word) => small[own]!.includes(word))) return null;
  const from = Object.keys(small).find((tag) => tag !== own && strange.some((word) => small[tag]!.includes(word) && !alsoCode.has(word)));
  return from ? 'it is in another language than the message' : null;
}
