// `node tests/missing-words.ts <language> [--faults]`: what a language still lacks, for whoever writes it. For each text its key, the English, the
// Vietnamese and where it stands. `--faults`: what is wrong with what is there. How a file is made: `docs/languages.md`.
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { languages, languageTags, type Language } from '../protocol/languages.ts';
import { faultsOf, filesOf, folders, formsIn, formsNeeded, root, type Forms } from './word-files.ts';

const [language, more] = process.argv.slice(2) as [Language, string | undefined];
if (!(language in languages)) {
  console.error(`Which language? One of ${languageTags.join(' ')}`);
  process.exit(1);
}
const show = (forms: Forms | undefined) => (!forms ? '-' : Object.keys(forms).length === 1 ? forms.other! : Object.entries(forms).map(([form, text]) => `${form}: ${text}`).join(' | ')).replaceAll('\n', '\\n');

const code = globSync(['{web,core,adapters,runner,shells}/**/*.{ts,tsx}', 'desktop/*.ts', 'tui/src/**/*.rs'], { cwd: root }).filter((file) => !/\/(tests|testkit)\/|\/show/.test(file)).sort()
  .map((file) => ({ file, lines: readFileSync(path.join(root, file), 'utf8').split('\n') }));
/** The first places that hold these letters. */
function placesOf(part: string, inside: RegExp): string[] {
  return code.filter(({ file }) => inside.test(file)).flatMap(({ file, lines }) => lines.flatMap((line, at) => (line.includes(part) ? [`${file}:${at + 1}`] : []))).slice(0, 3);
}
/** By its key, else by the beginning of it, where the rest is put in by the code: `act.did.${kind}`. */
function whereIs(folder: (typeof folders)[number], key: string, english: string): string[] {
  if (folder === 'protocol/words') return placesOf(english.split(/\{\w+\}/).toSorted((a, b) => b.length - a.length)[0]!.split('\n').toSorted((a, b) => b.length - a.length)[0]!, /^(core|adapters|runner|shells)\//);
  const inside = new RegExp(`^${folder.split('/')[0]}/`);
  const names = key.split('.');
  const whole = placesOf(folder === 'tui/words' ? `"${key}"` : `'${key}'`, inside);
  for (let left = names.length - 1; whole.length === 0 && left > 0; left--) whole.push(...placesOf(folder === 'tui/words' ? `"${names.slice(0, left).join('.')}.{` : `\`${names.slice(0, left).join('.')}.\${`, inside));
  return whole;
}

let lacks = 0;
for (const folder of folders) {
  const [english, vietnamese, own] = [filesOf(folder, 'en')!, filesOf(folder, 'vi')!, filesOf(folder, language)];
  if (more === '--faults') {
    for (const fault of own ? faultsOf(language, own, english) : [`${folder}/${language}.json is not there`]) if (!fault.endsWith(': missing')) console.log(`${folder} ${fault}`);
    continue;
  }
  const mine = own ? formsIn(own) : new Map();
  const other = formsIn(vietnamese);
  for (const [key, forms] of formsIn(english)) {
    if (mine.has(key)) continue;
    if (lacks++ === 0) console.log(`Forms of a plural in ${languages[language]}: ${formsNeeded(language).join(', ')}\n`);
    console.log(`${folder} ${key}\n  en ${show(forms)}\n  vi ${show(other.get(key))}\n  in ${whereIs(folder, key, forms.other!).join(', ') || 'no code names it: it may be left over'}`);
  }
}
if (more !== '--faults') console.log(lacks === 0 ? `${languages[language]} has every text` : `\n${lacks} texts are missing in ${languages[language]}`);
