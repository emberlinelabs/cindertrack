/** The languages of the app, each by its own name: the one list both sides read. English is the one every other is read beside. */
export const languages = {
  cs: 'Čeština',
  de: 'Deutsch',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  he: 'עברית',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  ja: '日本語',
  ko: '한국어',
  'pt-BR': 'Português (Brasil)',
  ru: 'Русский',
  tr: 'Türkçe',
  vi: 'Tiếng Việt',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
} as const;
export type Language = keyof typeof languages;
export const languageTags = Object.keys(languages) as Language[];

/** Which of ours serves a tag as a browser or a person names it (`vi-VN`, `zh-HK`, `pt`, `iw`). Null: none does, or it is no tag. */
export function languageOf(tag: string): Language | null {
  let asked: Intl.Locale;
  try {
    // Old names become new ones (`iw`, `in`), and the script tells the two kinds of Chinese apart where only a region was named.
    asked = new Intl.Locale(tag).maximize();
  } catch {
    return null;
  }
  if (asked.language === 'zh') return asked.script === 'Hant' ? 'zh-TW' : 'zh-CN';
  if (asked.language === 'pt') return 'pt-BR';
  return languageTags.find((one) => one === asked.language) ?? null;
}

/** The first of a person's languages that we have, as they named it (`en-GB` stays so, for its dates), else English. */
export const firstOf = (wanted: readonly string[]): string => wanted.find((tag) => languageOf(tag) !== null) ?? 'en';

export const directionOf = (tag: string): 'ltr' | 'rtl' => (languageOf(tag) === 'he' ? 'rtl' : 'ltr');
