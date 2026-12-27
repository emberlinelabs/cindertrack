import type { Texts } from '../../protocol/words.ts';
import { readerOf } from '../../protocol/words.ts';
import { saidIn, type Said } from '../../protocol/said.ts';
import { untilThere } from '../live/until-there.ts';

const files = import.meta.glob<Texts>('../../protocol/words/*.json', { import: 'default' });

/** For a person who reads English there is nothing to do, and nothing to load. */
export async function loadSaid(language: string, tag: string): Promise<Said> {
  const own = files[`../../protocol/words/${language}.json`];
  if (language === 'en' || !own) return (text) => text;
  const [english, texts] = await Promise.all([files['../../protocol/words/en.json']!, own].map((load) => untilThere(load))) as [Texts, Texts];
  return saidIn(english, readerOf<string>(tag, texts, english));
}
