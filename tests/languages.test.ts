import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { languages, languageTags } from '../protocol/languages.ts';
import { longer, madeUp, turned } from './made-up.ts';
import { textsInCode, textsOf } from './texts-in-code.ts';
import { faultsOf, filesOf, folders, formsIn, formsNeeded, root, twiceIn, type Folder } from './word-files.ts';

/** Keys that read as in English in one language and are right so. How to name one: `docs/languages.md`. */
const same: Partial<Record<string, string[]>> = { he: ['settings.webhooks.name', 'desk.hooks.name'], de: ['settings.webhooks.name', 'desk.hooks.name', 'pull.review', 'pull.short', 'change.branches', 'frame.agent'], cs: ['frame.as', 'pull.review', 'ask.helper', 'stats.helperTurn', 'frame.agent'], es: ['settings.homes.general', 'settings.webhooks.name', 'desk.hooks.name', 'pull.all', 'goal.no', 'ask.part.no', 'tui.unit.minute'], fr: ['chat.sources', 'settings.homes.instructions', 'settings.rings.name', 'list.menu.rings', 'settings.webhooks.name', 'desk.hooks.name', 'pull.all', 'change.branches', 'settings.server.licence', 'tui.keys.menu', 'tui.unit.minute', 'tui.versions', 'menu.services'], id: ['chat.diagram.name', 'menu.edit', 'box.presets.one'], it: ['goal.no', 'ask.part.no', 'tui.unit.minute', 'settings.agent.account'], 'pt-BR': ['change.branches', 'settings.webhooks.name', 'desk.hooks.name', 'pull.all', 'pull.short', 'tui.unit.minute'], vi: ['flow.name', 'frame.flow'] };

for (const language of languageTags) {
  const missing = folders.filter((folder) => filesOf(folder, language) === null);
  test(`${languages[language]} (${language}) has every text, with its holes and its plurals`, { todo: missing.length > 0 && `no file yet in ${missing.join(', ')}` }, () => {
    const faults = folders.filter((folder) => !missing.includes(folder)).flatMap((folder) =>
      faultsOf(language, filesOf(folder, language)!, filesOf(folder, 'en')!, new Set(same[language])).map((fault) => `${folder}/${language}.json ${fault}`));
    assert.deepEqual([...faults, ...missing.map((folder) => `${folder}/${language}.json is not there`)], []);
  });
}

test('no key stands twice in a group, for only the last one would be read', () => {
  const files = folders.flatMap((folder) => globSync(`${folder}/*.json`, { cwd: root }));
  assert.deepEqual(files.flatMap((file) => twiceIn(readFileSync(path.join(root, file), 'utf8')).map((key) => `${file} ${key}`)), []);
  assert.deepEqual(twiceIn('{ "a": { "b": "c: {n}", "d": "" }, "b": "", "a": "" }'), ['a']);
});

test('no file stands there for a language the app does not have', () => {
  const found = folders.flatMap((folder) => globSync(`${folder}/*.json`, { cwd: root })).map((file) => path.basename(file, '.json'));
  assert.deepEqual([...new Set(found)].filter((name) => !(name in languages)), []);
});

/** Read by an agent, by a program with a key, or by whoever started the core in a terminal: it stays English. */
const notForPersons: [file: RegExp, why: string][] = [
  [/^core\/api\//, 'a program with a key'],
  [/^core\/agent-tools\/|^core\/[\w-]+\/tools\.ts$|^core\/crew\/(asking|choose|tells)\.ts$|^core\/letters\/|^core\/shells\/(for-agents|leave)\.ts$/, 'the tools of an agent'],
  [/^core\/surfaces\/(bindings|data|inside|pointers|pictures|tells|read|catalog)\.ts$/, 'an agent that builds a surface'],
  [/^core\/rounds\/events\.ts$/, 'a program that calls a schedule'],
  [/^core\/(start-options|cli|main|pair|command)\.ts$|^core\/command\/|^adapters\/try\.ts$|^adapters\/lines\/card\.ts$/, 'a terminal, or whoever writes a card'],
  [/^core\/store\/|^core\/chats\/runner-door\.ts$|^runner\/socket\.ts$|^adapters\/(claude|pi)\/gate\.ts$|^core\/machines\/(ssh|there)\.ts$|^web\/live\/key\.ts$/, 'our own log'],
  [/^runner\/calls\.ts$/, 'an agent whose tool is away'],
  [/^adapters\/notices\.ts$/, 'the web has its own words for each code'],
];
/** The same, for single sentences in files that also speak to persons; the beginning is enough. */
const notForPersonsHere = [
  // Said in the window of the command that could not start.
  'CinderTrack cannot write its data folder',
  // The word of a hook, to Claude.
  'Nobody has agreed to what this folder brings along now',
  // To the agent that called a tool.
  'The person did not answer', 'The person does not want this', 'The person has switched helpers off', 'A {} looks at the change', 'A folder of its own is cut', '"{}" keeps its agent', '"{}" is at work, and its model', '"{}" has not begun yet, so', 'The chat of "{}" was put away',
  'The person does not allow helpers', 'The folder of "{}" is gone', 'A helper gets no helpers', 'Your turn is over', 'You have no helper', 'No helper was begun', 'Only the chat that works', '"{}" is no target', 'The number in "{}" can be read', 'Who made the change', 'You may not run this command', 'This goal is over: it is',
  'This chat does not work on this goal', 'Another chat than the one', 'Nothing was shown: the person wants to see it', 'The usage limit that stopped you', 'Agents may not read the shells', 'A surface can be', 'There is no surface {} in', '"{}" has to be an object', 'Give only one of',
  'There is no file "{}"', '"{}" is larger than', '"{}" is no JSON', 'A new surface needs', 'You may not write files', 'There is no version', 'Nothing was changed: version', 'Nothing was done within', 'This is no whole JSON', '"{}" has to be a text',
  'This chat has no tool', 'This chat was begun with a key that has a budget', 'The person has taken over window', 'The person has stopped "{}"', 'The person gave window', 'The person allowed {}',
  'The process that keeps the shells is of an earlier', 'This shell has ended', 'Nothing was stopped. Name',
  // To a program that calls a schedule.
  'The time of this call', 'The signature does not fit', 'Calls are taken from',
  // Never leaves the core.
  'What the version before left', 'The page is not given out',
  'A strange Linux', 'A chat lies on the computer', 'A name or a command cannot hold',
  'The runner {} is not', 'A fence stands around a process from its beginning', 'This is no JPEG', 'Nobody has said where libraries', 'This CinderTrack keeps no tool server', 'Older rows: {}', 'A machine said more at once',
];

const plain = (text: string) => text.replaceAll(/\{\w*\}/g, '{}').replace(/\.$/, '');
const sentences = new Map([...formsIn(filesOf('protocol/words', 'en')!)].map(([key, { other }]) => [plain(other!), key]));

const isForPersons = ({ file, text }: { file: string; text: string }) => !notForPersons.some(([files]) => files.test(file)) && !notForPersonsHere.some((beginning) => text.startsWith(beginning));

test('what the core and the agents say to a person in English is known to the languages', () => {
  const strangers = textsInCode()
    .filter((one) => one.text !== '' && isForPersons(one) && !sentences.has(plain(one.text)))
    .map(({ file, line, text }) => `${file}:${line} ${JSON.stringify(text)}`);
  assert.deepEqual(strangers, [], 'put each into protocol/words/en.json and vi.json, or among those that are not for persons');
});

test('no hole of a sentence is filled with a word that stands in the code', () => {
  const strangers = textsInCode('{core,adapters,runner,shells,web}/**/*.{ts,tsx}').filter(isForPersons)
    .flatMap(({ file, line, inHoles }) => inHoles.filter((text) => !sentences.has(plain(text))).map((text) => `${file}:${line} ${JSON.stringify(text)}`));
  assert.deepEqual(strangers, [], 'write a whole sentence for each case, or for a clause of its own an entry in protocol/words');
});

test('no sentence is kept that the code does not say any more', () => {
  const code = globSync('{core,adapters,runner,shells,protocol,web/live}/**/*.ts', { cwd: root }).filter((file) => !/\/tests\//.test(file)).map((file) => readFileSync(path.join(root, file), 'utf8')).join('\n');
  const squeezed = code.replaceAll(/\\n/g, '\n').replaceAll(/\\(['"`])/g, '$1');
  // Each piece between two holes stands in the code as it is.
  const gone = [...sentences].filter(([text]) => !text.split('{}').every((piece) => squeezed.includes(piece))).map(([, key]) => key);
  assert.deepEqual(gone, []);
});

test('the check sees what it forbids', () => {
  const model = { hi: 'Hi {name}', found: { one: '{count} goal found', other: '{count} goals found' }, save: 'Save now', git: 'Git' };
  assert.deepEqual(faultsOf('vi', { hi: 'Chào {ten}', found: { one: 'x', other: '{count} việc' }, extra: 'x', save: 'Save now', git: 'Git' }, model), [
    'extra: not in English', 'hi: other holes ({ten} {name})', 'found: "one" is no form of vi', 'save: as in English',
  ]);
  assert.deepEqual(faultsOf('ru', { hi: 'Привет, {name}', found: { one: '{count} цель', other: '{count} цели' }, save: 'Сохранить всё прямо сейчас' }, model), [
    'found: no form "many"', 'found: no form "few"', 'save: more than twice as long (Сохранить всё прямо сейчас)', 'git: missing',
  ]);
  assert.deepEqual(['ru', 'fr', 'ja', 'he'].map((language) => formsNeeded(language).sort().join()), ['few,many,one,other', 'one,other', 'other', 'one,other,two']);
  assert.deepEqual(textsOf('web/a.ts', "t('a', { what: isIt ? 'merge' : b, by: c('d') }); refuse('x', `It is not signed in${how ? `. Run ${how}` : ''}, so there.`);").map(({ inHoles }) => inHoles), [['merge'], ['. Run {}']]);
  assert.deepEqual(textsOf('a.ts', "const a = () => { throw new Refusal(404, 'x', isIt ? `The ${b.c} is gone.` : 'It never was there'); };").map(({ text }) => text), ['The {} is gone.', 'It never was there']);
});

test('the two made-up languages have every text with its holes, and are as long as they say', () => {
  for (const folder of folders) {
    const english = filesOf(folder, 'en')!;
    assert.deepEqual(faultsOf('he', madeUp(english, 'he', turned), english), [], folder);
    assert.deepEqual(faultsOf('de', madeUp(english, 'de', longer), english), [], folder);
  }
  assert.equal(longer('Search the chat {name}…').length, 'Search the chat {name}…'.length + 8);
});

/** Words of our own that were given up for the usual ones (docs/languages.md): a stranger had to learn them. */
const givenUp: Record<'en' | 'vi', RegExp[]> = {
  en: [
    /\bhelpers?\b/i, /\bfold(s|ed|ing)?\b.*\b(context|chats?)\b/i, /\bcontext\b.*\bfolded\b/i, /\bby heat\b|\bstill warm\b/i, /\bput to sleep\b/i,
    /\bputs?\b.*\baway\b/i, /(?<!ember )\brings?\b/i, /\btool servers?\b|\bMCP tools\b/i, /^stats$/i, /\bas at first\b|\bback to the default\b/i,
  ],
  vi: [/trợ thủ/i, /(gộp|gọn) ngữ cảnh/i, /theo nhiệt|còn ấm/i, /cho ngủ/i, /(?<!\p{L})cất đi(?!\p{L})/iu, /(?<!\p{L})(chuông|rung)(?!\p{L})/iu, /máy chủ công cụ|công cụ MCP/i],
};
const broughtBack = (language: 'en' | 'vi', text: string) => givenUp[language].some((word) => word.test(text.replace(/\{\w+\}/g, '')));

test('a thing has the word other apps have for it, not one of our own', () => {
  const back = folders.flatMap((folder) => (['en', 'vi'] as const).flatMap((language) =>
    // Under `also` stands whatever somebody may call a thing who looks for it.
    [...formsIn(filesOf(folder, language)!)].filter(([key]) => !key.startsWith('settings.also.')).flatMap(([key, form]) => (Object.values(form) as string[]).filter((text) => broughtBack(language, text)).map((text) => `${folder}/${language}.json ${key}: ${text}`))));
  assert.deepEqual(back, []);
  assert.deepEqual(['Stop this helper', 'Fold the context', 'Fold all files', '{helpers} at work'].map((text) => broughtBack('en', text)), [true, true, false, false]);
});

test('every folder has English and Vietnamese', () => {
  for (const folder of folders as readonly Folder[]) assert.ok(filesOf(folder, 'en') && filesOf(folder, 'vi'), folder);
});
