import { languageOf, type Language } from '../protocol/languages.ts';
import { readerOf, type KeyOf, type Reader, type Texts } from '../protocol/words.ts';
import cs from './words/cs.json' with { type: 'json' };
import de from './words/de.json' with { type: 'json' };
import en from './words/en.json' with { type: 'json' };
import es from './words/es.json' with { type: 'json' };
import fr from './words/fr.json' with { type: 'json' };
import he from './words/he.json' with { type: 'json' };
import id from './words/id.json' with { type: 'json' };
import it from './words/it.json' with { type: 'json' };
import ja from './words/ja.json' with { type: 'json' };
import ko from './words/ko.json' with { type: 'json' };
import ptBR from './words/pt-BR.json' with { type: 'json' };
import ru from './words/ru.json' with { type: 'json' };
import tr from './words/tr.json' with { type: 'json' };
import vi from './words/vi.json' with { type: 'json' };
import zhCN from './words/zh-CN.json' with { type: 'json' };
import zhTW from './words/zh-TW.json' with { type: 'json' };

/** Bundled with the window: it has to speak before there is a core, and when there will be none. */
const files: Record<Language, Texts> = { cs, de, en, es, fr, he, id, it, ja, ko, 'pt-BR': ptBR, ru, tr, vi, 'zh-CN': zhCN, 'zh-TW': zhTW };

export type Words = Reader<KeyOf<typeof en>>;
/** `tag`: as the core or the system names the language. */
export function wordsIn(tag: string): Words {
  const language = languageOf(tag);
  return readerOf(language ? tag : 'en', language && files[language], en);
}
