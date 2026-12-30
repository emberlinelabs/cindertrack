import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { forNpm } from '../npm-readme.mjs';
import { withNumbers } from './measure/numbers.ts';

const root = path.join(import.meta.dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
// `**` passes over a folder whose name begins with a dot.
const documents = fs.globSync(['**/*.md', '.agents/**/*.md'], { cwd: root, exclude: (name) => ['node_modules', 'dist', 'target', 'out'].includes(path.basename(name)) });
const translations = documents.filter((file) => /^docs\/README\..+\.md$/.test(file));

/** Seen on npm too, where the packed file has no pictures. */
const published = 'https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/';
const fences = /^```.*\n([\s\S]*?)^```$/gm;

/** What a document leads to, from the root; addresses elsewhere are left out. */
function leadsTo(file: string): string[] {
  const text = read(file).replace(fences, '').replace(/`[^`\n]*`/g, '');
  return [...text.matchAll(/\]\(([^)\s]+)\)|\b(?:src|srcset|href)="([^"]+)"/g)]
    .map(([, link, picture]) => (link ?? picture)!)
    .flatMap((to) => {
      if (to.startsWith(published)) return [to.slice(published.length)];
      if (/^[a-z]+:/.test(to)) return [];
      const [name = '', heading] = to.split('#');
      const place = name === '' ? file : path.posix.join(path.posix.dirname(file), name);
      return [heading === undefined ? place : `${place}#${heading}`];
    });
}
const headingsOf = (file: string) => [...read(file).replace(fences, '').matchAll(/^(#+) (.+)$/gm)].map(([, marks, words]) => ({ level: marks!.length, words: words! }));
/** As GitHub names the place of a heading. */
const placeOf = (words: string) => words.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-');

test('no document waits for a word of ours', () => {
  assert.ok(documents.includes('README.md') && documents.includes('docs/api.md'), 'the search found the documents');
  assert.deepEqual(documents.filter((file) => /<!--\s*lead:/.test(read(file))), []);
});

test('each link and picture of a document leads to something', () => {
  const nowhere = documents.flatMap((file) => leadsTo(file).filter((to) => {
    const [place = '', heading] = to.split('#');
    return !fs.existsSync(path.join(root, place)) || (heading !== undefined && !headingsOf(place).some(({ words }) => placeOf(words) === heading));
  }).map((to) => `${file}: ${to}`));
  assert.deepEqual(nowhere, []);
});

test('each README in another language has the headings, commands, links and pictures of the English', () => {
  assert.deepEqual(translations.map((file) => file.slice('docs/README.'.length, -'.md'.length)).sort(), ['de', 'id', 'ja', 'ko', 'ru', 'tr', 'vi', 'zh-CN', 'zh-TW']);
  const all = ['README.md', ...translations];
  const shapeOf = (file: string) => ({
    headings: headingsOf(file).map(({ level }) => level),
    // The words behind a # are for people.
    commands: [...read(file).matchAll(fences)].map(([, code]) => code!.replace(/ +# .*$/gm, '')),
    // Each leads to all the others.
    leads: [...leadsTo(file), file].filter((to) => all.includes(to)).sort(),
    // A place on the page itself has the name of its heading in that language.
    others: leadsTo(file).filter((to) => !all.includes(to.split('#')[0]!)).sort(),
    rows: read(file).split('\n').filter((line) => line.startsWith('|')).length,
    points: read(file).split('\n').filter((line) => /^(?:-|\d\.) /.test(line)).length,
  });
  const english = shapeOf('README.md');
  for (const file of translations) assert.deepEqual(shapeOf(file), english, file);
});

test('the README is short enough for somebody who has never seen the app', () => {
  const words = read('README.md').replace(/<[^>]+>|\]\([^)]+\)/g, '').split(/\s+/).length;
  assert.ok(words <= 900, `README.md has ${words} words: docs/details.md has room for the rest`);
});

test('npm shows a README that leads to our files, without what only GitHub understands', () => {
  const page = forNpm(read('README.md'));
  assert.doesNotMatch(page, /\[![A-Z]+\]|<\/?(?:picture|source)\b/);
  assert.match(page, /^> ### This app is all vibe coded$/m);
  const within = [...page.matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)].map(([, link, picture]) => (link ?? picture)!);
  assert.ok(within.length > 25);
  // To a place on the page itself, or an address.
  assert.deepEqual(within.filter((to) => !/^(?:#|https:\/\/)/.test(to)), []);
  for (const to of within.filter((one) => one.startsWith('https://github.com/emberlinelabs/cindertrack/blob/main/'))) assert.ok(fs.existsSync(path.join(root, to.split('/blob/main/')[1]!.split('#')[0]!)), to);
});

test('a README names a button as the app does in that language', () => {
  const names = ['settings.name', 'box.asGoal', 'box.permissions.fenced', 'settings.homes.devices', 'settings.devices.turnOn'];
  for (const file of ['README.md', ...translations]) {
    const words = `web/words/${/README\.(.+)\.md$/.exec(file)?.[1] ?? 'en'}.json`;
    // The languages come one after the other.
    if (!fs.existsSync(path.join(root, words))) continue;
    const text = read(file);
    const said = names.map((name) => name.split('.').reduce((all, part) => all?.[part], JSON.parse(read(words))) as unknown as string);
    assert.deepEqual(said.filter((name) => !text.includes(`**${name}**`) && !text.includes(`\n| ${name}`)), [], `${file}, ${words}`);
  }
});

test('the numbers in the documents are those that were measured last', () => {
  const last = JSON.parse(read('tests/measure/last.json'));
  const page = read('docs/details.md');
  assert.equal(withNumbers(page, last), page, 'npm run measure writes them');
  assert.match(page, new RegExp(`\\| ${last.at}, ${last.computer} \\|`));
});

test('what a guide has in bold stands on the screen just so, each has a picture, and none is long', () => {
  const texts = new Set<string>();
  const take = (one: unknown): void => void (typeof one === 'string' ? texts.add(one) : Object.values(one as object).forEach(take));
  take(JSON.parse(read('web/words/en.json')));
  const guides = documents.filter((file) => file.startsWith('docs/guide/'));
  assert.equal(guides.length, 9);
  const wrong = guides.flatMap((file) => [...read(file).matchAll(/\*\*(.+?)\*\*/g)].map(([, words]) => words!).filter((words) => words !== 'bold' && !texts.has(words)).map((words) => `${file}: ${words}`));
  assert.deepEqual(wrong, []);
  for (const file of guides.filter((file) => !file.endsWith('README.md'))) {
    assert.match(read(file), /<picture>/, file);
    const words = read(file).replace(/<[^>]+>/g, '').split(/\s+/).length;
    // About a screen and a half.
    assert.ok(words <= 450, `${file} has ${words} words`);
  }
});

test('`cindertrack` and `ct`, its short name, know the same commands', () => {
  const within = (file: string, form: RegExp) => [...form.exec(read(file))![1]!.matchAll(/['"]?([a-z][a-z-]*)['"]?(?:: \w+)?/g)].map(([, name]) => name!).filter((name) => name !== 'try-out').sort();
  const ours = within('core/command.ts', /const commands: .+ = \{(.+?)\};/);
  assert.ok(ours.length > 5 && ours.includes('update'), ours.join());
  // What begins with two lines is a flag that stands alone.
  assert.deepEqual(within('cindertrack.mjs', /const commands = \[(.+?), '--/), ours);
  assert.deepEqual(within('tui/src/main.rs', /const COMMANDS: .+ = \[(.+?)\];/), ours);
});
