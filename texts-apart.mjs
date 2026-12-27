// The texts of the web come in three parts: what the first page says, what the talk says besides, and all the rest. Nobody keeps a list: the code
// of a part names its texts, so the files `web/words/<language>.json` stay whole, and what a language still lacks is filled in from the English.
import fs from 'node:fs';
import path from 'node:path';

const web = path.join(import.meta.dirname, 'web');
const read = (file) => fs.readFileSync(file, 'utf8');
const textsOf = (language) => JSON.parse(read(path.join(web, 'words', `${language}.json`)));
const isText = (value) => typeof value === 'string' || typeof value.other === 'string';

/** Where each part begins; to it belongs what is imported from there and not in an earlier part. */
export const parts = ['main.tsx', 'frame/talk-pieces.ts'];

/** Every text with its key. */
function flat(texts, before = '') {
  return Object.entries(texts).flatMap(([name, value]) => (isText(value) ? [[before + name, value]] : flat(value, `${before}${name}.`)));
}
function deep(pairs) {
  const texts = {};
  for (const [key, value] of pairs) {
    const names = key.split('.');
    const last = names.pop();
    names.reduce((at, name) => (at[name] ??= {}), texts)[last] = value;
  }
  return texts;
}

/** Which of `keys` a piece of code can ask for: named whole, by their group, or by a beginning that the code goes on with, and an end if it ends after one hole. */
export function askedIn(code, keys) {
  const groups = [...new Set(keys.map((key) => key.split('.')[0]))].join('|');
  const named = [...code.matchAll(new RegExp(`['"\`]((?:${groups})\\.[\\w.-]*)(\\$\\{(?:[^{}\`]*\\}([\\w.-]*)\`)?)?`, 'g'))];
  const whole = new Set(named.filter(([, , goesOn]) => !goesOn).map(([, name]) => name));
  const begun = [...[...whole].filter((name) => name.endsWith('.')).map((name) => [name, '']), ...named.filter(([, , goesOn]) => goesOn).map(([, name, , end = '']) => [name, end])];
  return keys.filter((key) => whole.has(key) || begun.some(([name, end]) => key.startsWith(name) && key.endsWith(end)) || key.split('.').some((_, at, names) => at > 0 && whole.has(names.slice(0, at).join('.'))));
}

/** All files of ours that come along with this one. What is imported later (`import()`) does not. */
function alongWith(file, found = new Set()) {
  if (found.has(file)) return found;
  found.add(file);
  for (const [, from] of read(file).matchAll(/^(?:import|export)\b(?!\s+type\b)[^;]*?['"](\.[^'"]+\.tsx?)['"]/gms)) alongWith(path.join(path.dirname(file), from), found);
  return found;
}

/** The texts a file says, with all that comes along with it. */
export const saidWith = (file) => askedIn([...alongWith(path.join(web, file))].map(read).join('\n'), flat(textsOf('en')).map(([key]) => key));

/** The files of the talk that the first page does without; or of another file that comes later. */
export function talkFiles(from = parts[1]) {
  const [first, later] = [parts[0], from].map((part) => alongWith(path.join(web, part)));
  return later.difference(first);
}

/** The keys of each part, in their order. */
export function apart() {
  const keys = flat(textsOf('en')).map(([key]) => key);
  const taken = new Set();
  const named = parts.map((part) => {
    const code = [...alongWith(path.join(web, part))].map(read).join('\n');
    const mine = askedIn(code, keys).filter((key) => !taken.has(key));
    for (const key of mine) taken.add(key);
    return mine;
  });
  return [...named, keys.filter((key) => !taken.has(key))];
}

/** `./vi.json?part=0` within `web/words/`. A build fails when a part asks for a text that comes only later. */
export function textsApart() {
  let named;
  const isOurs = /\/web\/words\/([\w-]+)\.json\?part=(\d)$/;
  return {
    name: 'texts-apart',
    enforce: 'pre',
    load(id) {
      const [, language, part] = isOurs.exec(id) ?? [];
      if (!language) return null;
      named ??= apart();
      const [own, english] = [language, 'en'].map((one) => new Map(flat(textsOf(one))));
      const texts = JSON.stringify(deep(named[part].map((key) => [key, own.get(key) ?? english.get(key)])));
      return { code: `export default JSON.parse(${JSON.stringify(texts)})`, moduleType: 'js' };
    },
    buildStart() { named = undefined; },
    generateBundle(_, bundle) {
      const known = new Set();
      for (const [at, part] of parts.entries()) {
        for (const key of named?.[at] ?? []) known.add(key);
        const chunks = new Set();
        const take = (name) => {
          if (chunks.has(name) || bundle[name]?.type !== 'chunk') return;
          chunks.add(name);
          bundle[name].imports.forEach(take);
        };
        for (const [name, chunk] of Object.entries(bundle)) if (chunk.type === 'chunk' && chunk.moduleIds.includes(path.join(web, part))) take(name);
        const files = [...chunks].flatMap((name) => bundle[name].moduleIds).filter((id) => id.startsWith(web) && /\.tsx?$/.test(id));
        const late = named ? files.flatMap((file) => askedIn(read(file), named.slice(at + 1).flat()).map((key) => `${path.relative(web, file)}: ${key}`)) : [];
        if (late.length > 0) this.error(`These texts come later than what shows them (texts-apart.mjs):\n${late.slice(0, 20).join('\n')}`);
      }
    },
  };
}
