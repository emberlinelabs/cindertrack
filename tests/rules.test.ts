import assert from 'node:assert/strict';
import { globSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { apart, askedIn, saidWith, talkFiles } from '../texts-apart.mjs';
import { PaletteSchema, ShapeSchema } from '../protocol/services.ts';
import { contrast, palettesIn } from './colour.ts';

const web = path.join(import.meta.dirname, '..', 'web');
const tokens = 'styles/tokens.css';
const read = (file: string) => readFileSync(path.join(web, file), 'utf8');

// "Issue #1234" is a number, not a colour: digits alone after a word and a space pass.
type Rule = { name: string; forbidden: RegExp; only?: RegExp; mayIn?: RegExp };

/** The files that may write a style in place, each for a number that is measured, reckoned or dragged. */
const measured: Record<string, string> = {
  'parts/fuse.tsx': 'how much of the cache time is left, and where the light is',
  'parts/logo.tsx': 'a size given as a number, and the files of a mark',
  'parts/menu.tsx': 'the font a line names, to be chosen by its look',
  'frame/shell.tsx': 'widths a person dragged',
  'settings/workflow-page.tsx': 'how large the person wants to see the flow, and where the ways of a branch part',
  'settings/workflow-goal.tsx': 'where the words on a line back stand',
  'flow/lane.tsx': 'where on the axis of time a stretch and an hour stand',
  'stats/board/over-time.tsx': 'where the day that is read stands',
  'surfaces/parts.tsx': 'how much of a line a part of a drawing takes, as its agent wrote it',
  'surfaces/table.tsx': 'widths by the longest word of a column, and the room of the rows that are not drawn',
  'surfaces/chart.tsx': 'where the point that is read stands',
  'surfaces/compare.tsx': 'where the line between two pictures was dragged to',
  'surfaces/page.tsx': 'the height the agent of a page named',
  'chat/effort-slider.tsx': 'where the knob stands on its rail',
  'chat/markdown.tsx': 'the room of a cell, by how much stands in it',
  'chat/transcript.tsx': 'the room of the rows that are not drawn',
  'flow/views.tsx': 'how long each step took, at its place in time, and what part of the sum a turn used',
  'stats/board/panes.tsx': 'the day one reads, and how the tokens of an agent are parted',
  'schedules/run-line.tsx': 'a run as tall as it took long',
  'chat/turn-sum.tsx': 'the share of each kind of work in the time of a turn',
  'changes/turns-page.tsx': 'the lines of each turn, as tall as they are many',
  'start/away-card.tsx': 'when something happened, along the time one was away',
  'list/list.tsx': 'where a line stands in a list of which only what is in view is drawn',
  'list/chat-line.tsx': 'how much of its heat a chat has left',
  'start/homes/forge/forge.tsx': 'where each spark rises, and how',
  'start/homes/horizon/horizon.tsx': 'where the hour puts the sun, and the stars, which are reckoned',
  'start/homes/lagoon/lagoon.tsx': 'where each firefly and each bird is',
};

/** The drawings behind a new chat (`start/homes`): a picture has a left and a right in every language, its own colours, and moves until nobody has touched the page for a minute. */
const drawings = /^start\/homes\/(?:forge|horizon|lagoon|track|rift)\//;

/** One value of a shorthand: with four of them the second and the last are always the right and the left. */
const side = String.raw`(?:[\w.%-]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+`;
/** Each rule of DESIGN.md that a machine can keep: what no file of web/ may hold, and which may. */
const rules: Rule[] = [
  {
    name: 'colour',
    forbidden:
      /(?<![\w&/])(?!(?<=\w )#\d+\b)#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(?:bg|text|border|outline|ring|fill|stroke|from|via|to|decoration|accent|caret|divide|shadow)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)\b/i,
    mayIn: /^(?:styles\/(?:tokens|palettes|shape-palettes)\.css|start\/homes\/(?:lagoon|track)\/.*|drawn\/(?:(?:beasts|board|hand|line)\.ts|(?:board|score)\.css))$/,
  },
  {
    name: 'size',
    forbidden: /\btext-(?:xs|sm|base|lg|xl|\dxl)\b|\btext-\[\d|\bfontSize\b|\bfont-size:(?!\s*(?:var\(--size-|inherit))|\bfont:[^;}]*\d(?:px|rem)/,
    // A terminal is told its size as a number.
    mayIn: /^(?:styles\/(?:tokens|base)\.css|shells\/terminal\.ts)$/,
  },
  // What holds text grows with the text a person set in the browser. A least height may be in px, and so may a drawing and what has the height of a finger.
  { name: 'height', only: /\.css$/, forbidden: /(?<![\w-])line-height:[^;}]*\dpx|(?<![\w-])(?:height|block-size):\s*(?:max\()?(?:2[6-9]|3\d|4[0-3])px|--(?:bar|tall|tool|row):(?!\s*44px)[^;]*\dpx/ },
  { name: 'side', forbidden: /(?<![\w-])-?(?:[mp][lr]|left|right|border-[lr]|rounded-[lr]|scroll-[mp][lr])-(?:\d|\[|auto|px|full)|\btext-(?:left|right)\b|\b(?:margin|padding|border)-(?:left|right)\b/ },
  { name: 'side', only: /\.css$/, forbidden: /(?<![\w-])(?:left|right)\s*:|text-align:\s*(?:left|right)/, mayIn: drawings },
  { name: 'sides', only: /\.css$/, forbidden: new RegExp(`(?<![\\w-])(?:margin|padding):\\s*${side}\\s+(${side})\\s+${side}\\s+(?!\\1\\s*[;}])${side}\\s*[;}]`) },
  { name: 'motion', forbidden: /\binfinite\b|\banimate-(?:spin|pulse|ping|bounce)\b/, mayIn: /^(?:parts\/fuse\.css|shapes\/.*\.css|start\/homes\/.*\.css)$/ },
  // Corners grow with the thing, by name; up to 3 px is the end of a line or of a marked word.
  { name: 'corner', only: /\.css$/, forbidden: /border-radius:[^;}]*(?<![\w.-])(?:[4-9]|\d\d+)(?:\.\d+)?px/, mayIn: /^styles\/tokens\.css$/ },
  // Two libraries write styles into the page themselves.
  { name: 'important', only: /\.css$/, forbidden: /!important/, mayIn: /^(?:chat\/formula|shells\/page)\.css$/ },
  { name: 'all', forbidden: /\btransition-all\b|\btransition:\s*all\b/ },
  { name: 'layout', forbidden: /\bdata-layout\b|\bdataset\.layout\b|\blayout\s*[!=]==?\s*['"`]/, mayIn: /^(?:layouts\/|frame\/look\.ts$)/ },
  { name: 'shape', forbidden: /\bdata-shape\b|\bdataset\.shape\b|\bshape\s*[!=]==?\s*['"`]/, mayIn: /^(?:shapes\/|frame\/(?:look|shape)\.ts$|main\.tsx$|settings\/shapes\.tsx$|styles\/tokens\.css$)/ },
  { name: 'main', forbidden: /\bkind="main"[\s\S]*\bkind="main"/, mayIn: /^(?:parts|shapes)\// },
  { name: 'bracket', only: /\.tsx$/, forbidden: /(?<=["'`\s:])-?[a-z][a-z-]*-\[[^\]\s]+\](?=["'`\s])/ },
  { name: 'style', only: /\.tsx$/, forbidden: /\bstyle=\{\{/, mayIn: new RegExp(`^(?:${Object.keys(measured).join('|').replaceAll('.', '\\.')})$`) },
  // Around a talk that grows, a look that asks what stands inside (`:has`) is reckoned anew for all of it at each word: only of a page (`frame/shell.tsx`).
  { name: 'grows', only: /\.css$/, forbidden: /\.talk:has\(|:has\((?:[^()]|\([^()]*\))*\)\s*>\s*\*\s*\{/ },
  // Outside a layer a look would win over every layout.
  // Safari on an iPhone gives a radio button and a checkbox 16 px of their own, which `inset` does not stretch: only a corner could be pressed.
  { name: 'covers', only: /\.css$/, forbidden: /\binput\b[^{};]*\{(?=[^{}]*\binset: 0)(?![^{}]*\b(?:width|inline-size):)/ },
  { name: 'layer', only: /\.css$/, forbidden: /^(?!(?:\s|\/\*[\s\S]*?\*\/)*@layer (?:parts|screens|layouts)\b)/, mayIn: /^(?:styles|shapes)\// },
];
const broken = (file: string, text: string) =>
  rules.filter((rule) => rule.forbidden.test(text) && (rule.only?.test(file) ?? true) && !rule.mayIn?.test(file)).map((rule) => rule.name);

test('web/ keeps the rules of DESIGN.md', () => {
  const files = globSync('**/*.{ts,tsx,css}', { cwd: web })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => !/\.test\.tsx?$|(?:^|\/)(?:tests|dist)\/|^shells\/try\.ts$/.test(file));
  assert.ok(files.includes(tokens) && files.includes('main.tsx'), 'the search found the files');
  assert.deepEqual(files.flatMap((file) => broken(file, read(file)).map((name) => `${file}: ${name}`)), []);
});

/** One place each, but for these, which mean the same thing wherever they stand. */
const shared = new Set(['files-page', 'helper-row', 'on-its-way', 'over', 'show']);
test('two screens do not style the same class: whichever was loaded last would change the other', () => {
  const places = new Map<string, Set<string>>();
  for (const file of globSync('**/*.css', { cwd: web }).filter((one) => !/^(?:layouts|shapes|dist)\/|\/tests\//.test(one))) {
    let depth = 0;
    for (const [, before = '', sign] of read(file).replaceAll(/\/\*[^]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
      const name = sign === '{' && depth === 1 && /^\.([\w-]+)$/.exec(before.trim())?.[1];
      if (name) places.set(name, (places.get(name) ?? new Set()).add(file));
      depth += sign === '{' ? 1 : sign === '}' ? -1 : 0;
    }
  }
  assert.deepEqual([...places].filter(([name, files]) => files.size > 1 && !shared.has(name)).map(([name, files]) => `.${name} in ${[...files].join(' and ')}`), []);
});

/** What a shape may not do: reach out of itself, or bring a colour under a name of the palettes, so that it goes with all of them. */
function wrongIn(id: string, css: string): string[] {
  const plain = css.replaceAll(/\/\*[^]*?\*\//g, '').trim();
  const blocks = plain.split(/(?=@layer )/).map((one) => one.trim());
  const inside = new RegExp(`^@layer (?:worn|shapes) \\{\\s*@scope \\(\\[data-shape="${id}"\\]\\) to \\(\\[data-shape\\]\\) \\{[^]*\\}\\s*\\}$`);
  const colours = [...read(tokens).split('--low-hover')[0]!.matchAll(/^\s*--([\w-]+):/gm)].map(([, name]) => name!);
  return [
    ...blocks.filter((one) => !inside.test(one)).map((one) => `reaches out: ${one.slice(0, 40)}`),
    ...colours.filter((name) => new RegExp(`(?<![\\w-])--${name}\\s*:`).test(plain)).map((name) => `sets --${name}`),
  ];
}
const sheetOf = (id: string) => new RegExp(`\\b${id}: \\(\\) => import\\('\\.\\./shapes/([\\w-]+)\\.css'\\)`).exec(read('frame/shape-sheets.ts'))?.[1] ?? `no sheet of ${id}`;
test('every shape has its look, stays within it and leaves the colours to the palettes', () => {
  const [ours, ...others] = ShapeSchema.options;
  assert.equal(ours, 'cinder');
  assert.deepEqual(globSync('shapes/*.css', { cwd: web }).map((file) => path.basename(file, '.css')).sort(), others.map(sheetOf).sort());
  assert.deepEqual(others.flatMap((id) => wrongIn(id, read(`shapes/${sheetOf(id)}.css`)).map((wrong) => `${id}: ${wrong}`)), []);
});
test('the sheet of a shape is called as the shape is on the screen', () => {
  const names = read('settings/shapes.tsx');
  assert.deepEqual(ShapeSchema.options.slice(1).map((id) => new RegExp(`\\b${id}: '([^']+)'`).exec(names)?.[1]?.toLowerCase()), ShapeSchema.options.slice(1).map(sheetOf));
});
test('a field that a screen draws itself is known to every shape', () => {
  const fields = ShapeSchema.options.slice(1).map((id) => /:where\(([^{]*\.commit-box[^{]*)\) \{/.exec(read(`shapes/${sheetOf(id)}.css`))?.[1]?.replaceAll(/\s+/g, ' ').trim());
  assert.ok(fields[0]);
  assert.deepEqual(fields, fields.map(() => fields[0]));
});
test('a shape moves one thing without end, the sign of what is at work, and not for who asks for less motion', () => {
  for (const id of ShapeSchema.options.slice(1)) {
    const css = read(`shapes/${sheetOf(id)}.css`);
    assert.equal(css.match(/\binfinite\b/g)?.length, 1, id);
    assert.match(css, /\.mark\[data-state="working"\] \{[^}]*@media \(prefers-reduced-motion: no-preference\) \{ animation: [^;}]*\binfinite\b/, id);
  }
});
test('that check sees a shape that reaches out or brings a colour', () => {
  const good = '/* A. */\n@layer worn { @scope ([data-shape="a"]) to ([data-shape]) { .button { color: var(--ink); } } }\n@layer shapes { @scope ([data-shape="a"]) to ([data-shape]) { :scope { --corner: 6px; } } }';
  assert.deepEqual(wrongIn('a', good), []);
  assert.deepEqual(wrongIn('b', good).length, 2, 'the shape of another');
  assert.deepEqual(wrongIn('a', `${good}\n.button { color: red; }`).length, 1);
  assert.deepEqual(wrongIn('a', good.replace('--corner', '--ink')), ['sets --ink']);
});

test('the rules see what they forbid and let the rest pass', () => {
  const forbidden: [string, string, string][] = [
    ['chat/a.tsx', `<p className="text-red-500">`, 'colour'],
    ['chat/a.tsx', `<path fill="#fff" />`, 'colour'],
    ['chat/a.css', `@layer screens { p { color: oklch(0.7 0.1 50); } }`, 'colour'],
    ['chat/a.css', `@layer screens { p { border: 1px solid #fff; } }`, 'colour'],
    ['chat/a.tsx', `<p className="bg-[#000]">`, 'colour bracket'],
    ['chat/a.tsx', `<p className="text-sm">`, 'size'],
    ['chat/a.tsx', `<p className="text-[15px]">`, 'size bracket'],
    ['chat/a.css', `@layer screens { p { font-size: 14px; } }`, 'size'],
    ['chat/a.css', `@layer screens { p { font: 400 14px/20px var(--face-app); } }`, 'size'],
    ['chat/a.css', `@layer screens { p { line-height: 20px; } }`, 'height'],
    ['chat/a.css', `@layer screens { p { height: 28px; } }`, 'height'],
    ['chat/a.css', `@layer screens { p { --row: 46px; } }`, 'height'],
    ['chat/a.tsx', `<p className="ml-2">`, 'side'],
    ['chat/a.tsx', `<p className="flex -left-3">`, 'side'],
    ['chat/a.tsx', `<p className="text-right">`, 'side'],
    ['chat/a.css', `@layer screens { p { padding-left: 4px; } }`, 'side'],
    ['chat/a.css', `@layer screens { p { left: 4px; } }`, 'side'],
    ['chat/a.css', `@layer screens { p { padding: 0 var(--space-4) 0 calc(var(--space-4) + var(--tool)); } }`, 'sides'],
    ['chat/a.css', `@layer screens { p { border-radius: 0 6px 6px 0; } }`, 'corner'],
    ['chat/a.css', `@layer screens { p { margin: 0 !important; } }`, 'important'],
    ['chat/a.tsx', `<p className="animate-spin">`, 'motion'],
    ['chat/a.css', `@layer screens { p { animation: turn 1s infinite; } }`, 'motion'],
    ['chat/a.tsx', `<p className="transition-all">`, 'all'],
    ['chat/a.tsx', `if (layout === 'beside') x();`, 'layout'],
    ['chat/a.css', `@layer screens { [data-layout='beside'] p { margin: 0; } }`, 'layout'],
    ['chat/a.css', `@layer screens { [data-shape='affect'] p { margin: 0; } }`, 'shape'],
    ['goals/a.tsx', `<Button kind="main">Commit</Button>\n<Button kind="main">Merge</Button>`, 'main'],
    ['chat/a.css', `/* a line */ p { margin: 0; }`, 'layer'],
    ['chat/a.css', `@layer screens { p > input { position: absolute; inset: 0; } }`, 'covers'],
    ['chat/a.css', `@layer screens { .talk:has(.start) > .bar { margin: 0; } }`, 'grows'],
    ['chat/a.css', `@layer screens { .leaf { &:has(.layouts) > * { margin: 0; } } }`, 'grows'],
    ['chat/a.tsx', `<p className="flex p-[13px]">`, 'bracket'],
    ['chat/a.tsx', `<p className={open ? 'desk:rounded-[10px]' : ''}>`, 'bracket'],
    ['chat/a.tsx', `<p style={{ marginTop: 4 }}>`, 'style'],
  ];
  for (const [file, text, rule] of forbidden) assert.deepEqual(broken(file, text), rule.split(' '), `${file}: ${text}`);

  const allowed: [string, string][] = [
    ['chat/a.tsx', `<p className="bg-lift text-app text-soft ms-2 pe-4 text-end transition-colors">Issue #1234 is open</p>`],
    ['chat/a.tsx', `<a href="#talk" className="border-edge rounded-control">&#8217;</a><Fuse left={0.4} />`],
    ['chat/a.css', `/* a line */\n@layer screens { p { font-size: var(--size-small); inset-inline-start: 0; --left: 1; padding: 0 var(--space-4) calc(1px + env(x, 0px)) var(--space-4); margin: 0 auto 1px; } }`],
    ['chat/a.css', `@layer screens { .talk[data-page]:has(.start) > .bar { margin: 0; } }`],
    ['chat/a.css', `@layer screens { p > input { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; } }`],
    ['parts/fuse.css', `@layer parts { .fuse { animation: burn var(--burn) linear infinite; } }`],
    ['parts/fuse.tsx', `<i style={{ '--left': left }} />`],
    ['chat/a.tsx', `<p className="data-[on]:text-ink">{rows[1]}</p>`],
    ['layouts/chat.css', `@layer layouts { [data-layout='beside'] p { margin: 0; } }`],
    ['goals/a.tsx', `<Button>Request changes…</Button><Button kind="main">Merge and push</Button>`],
  ];
  for (const [file, text] of allowed) assert.deepEqual(broken(file, text), [], `${file}: ${text}`);
});

/** What a class like `bg-raised` may end in, by what it begins with, as tokens.css hands it to Tailwind. */
const kinds: Record<string, string[]> = {
  text: ['color', 'text'], font: ['font', 'font-weight'], rounded: ['radius'], shadow: ['shadow'],
  ...Object.fromEntries(['bg', 'border', 'outline', 'ring', 'fill', 'stroke', 'decoration', 'accent', 'caret', 'divide'].map((name) => [name, ['color']])),
};
const plain = /^(?:none|transparent|current|inherit|start|end|center|justify|balance|pretty|wrap|nowrap|ellipsis|clip|solid|dashed|dotted|hidden|collapse|separate|full|[trbsexy]|[tb][se]|[\d.]+)$/;

/** Names of tokens a file uses that nobody has set. With something to fall back on (`var(--a, b)`) one may be missing. */
function unknownIn(text: string, set: Set<string>): string[] {
  const vars = [...text.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]!).filter((name) => !set.has(name));
  const strings = [...text.matchAll(/\bclassName=(?:"([^"]*)"|\{([^}]*)\})/g)].flatMap(([, whole, code]) => whole ?? [...code!.matchAll(/(['"`])(.*?)\1/g)].map((match) => match[2]!));
  const classes = strings.join(' ').split(/\s+/).filter((name) => {
    const [, kind, end] = /^(?:[\w-]+:)*(text|font|rounded|shadow|bg|border|outline|ring|fill|stroke|decoration|accent|caret|divide)(?:-(?:[trbsexy]|[tb][se]|[se][se]))?-(.+)$/.exec(name) ?? [];
    return kind && !plain.test(end!) && !kinds[kind]!.some((space) => set.has(`--${space}-${end}`));
  });
  return [...vars, ...classes];
}

test('every token that is used is there', () => {
  const files = globSync('**/*.{tsx,css}', { cwd: web }).filter((file) => !/(?:^|[\\/])(?:tests|dist)[\\/]/.test(file));
  const set = new Set(files.flatMap((file) => [...read(file).matchAll(/(?<=[\s;{'"])(--[\w-]+)(?=['"]?\]?\s*:)/g)].map((match) => match[1]!)));
  assert.deepEqual(files.flatMap((file) => unknownIn(read(file), set).map((name) => `${file}: ${name}`)), []);

  const some = new Set(['--ink', '--color-ink', '--text-small', '--radius-box']);
  assert.deepEqual(unknownIn(`<p className="text-inc text-ink desk:text-small text-start border-s-ink border-b rounded-bux rounded-box" />`, some), ['text-inc', 'rounded-bux']);
  assert.deepEqual(unknownIn(`<p className={on ? 'bg-ink' : 'bg-lost'} />`, some), ['bg-lost']);
  assert.deepEqual(unknownIn(`p { color: var(--ink); background: var(--desk); height: var(--own, 4px); }`, some), ['--desk']);
});

type Words = { [name: string]: string | Words };
const textsIn = (words: Words, way = ''): [key: string, text: string][] =>
  Object.entries(words).flatMap(([name, value]): [string, string][] => (typeof value === 'string' ? [[way + name, value]] : textsIn(value, `${way}${name}.`)));
/** One clause under 40 letters is a label and ends without a full stop; nobody shouts. */
const misspelt = (text: string) => text.includes('!') || (text.length < 40 && /^[^.?…]*\.$/.test(text));

test('labels end without a full stop, and nothing is shouted', () => {
  const inEnglish = new Map(textsIn(JSON.parse(read('words/en.json')) as Words));
  assert.deepEqual([...inEnglish.values()].filter(misspelt), []);
  // How long a clause is differs by language, so the English says which is a label.
  for (const file of globSync('words/*.json', { cwd: web })) {
    const wrong = textsIn(JSON.parse(read(file)) as Words).filter(([key, text]) => {
      const english = inEnglish.get(key) ?? inEnglish.get(key.replace(/\.\w+$/, '.other'));
      return /[!！]/.test(text) || (english !== undefined && !/[.?…:]$/.test(english) && /[.。]$/.test(text));
    });
    assert.deepEqual(wrong, [], file);
  }
  assert.deepEqual(['Copy.', 'Done!', 'Copy', 'Connection lost. May be out of date.', 'Opening…', 'Ask an agent to do something, and what it does shows here.'].filter(misspelt), ['Copy.', 'Done!']);
});

const code = ['code-key', 'code-val', 'code-num', 'code-fn', 'code-type'];
/** What has to be read on what, and how well. */
const pairs: [on: string[], names: string[], least: number][] = [
  [['lower', 'low', 'ground', 'raised', 'box', 'over', 'glow'], ['ink', 'soft', 'faint', 'fire-text', 'plus', 'minus', ...code], 4.5],
  [['lower', 'low', 'ground', 'raised', 'box', 'over'], ['edge', 'fire-text'], 3],
  [['lift'], ['ink', 'soft', 'faint'], 4.5],
  [['fire'], ['on-fire'], 4.5],
  [['cord'], ['ink'], 4.5],
  [['plus-row', 'minus-row'], ['ink', 'faint', ...code], 4.5],
  [['plus-word', 'minus-word'], ['ink', ...code], 4.5],
  [['plus-row'], ['plus'], 4.5],
  [['minus-row'], ['minus'], 4.5],
];

test('every palette can be read, by day and by night', () => {
  const palettes = palettesIn(...globSync('styles/{tokens,palettes,shape-palettes}.css', { cwd: web }).toSorted().reverse().map(read));
  assert.equal(palettes.length, PaletteSchema.options.length);
  for (const { id, palette } of palettes)
    for (const [grounds, names, least] of pairs)
      for (const ground of grounds)
        for (const name of names)
          for (const look of [0, 1] as const) {
            const found = contrast(palette[name]![look], palette[ground]![look]);
            assert.ok(found >= least, `${id}, ${look ? 'night' : 'day'}: ${name} on ${ground} is ${found.toFixed(2)}, needs ${least}`);
          }
});

test('our own faces are under 140 KB together, and every family has its licence', () => {
  const files = globSync('styles/fonts/*.woff2', { cwd: web });
  const size = (some: string[]) => some.reduce((sum, file) => sum + statSync(path.join(web, file)).size, 0);
  assert.ok(size(files.filter((file) => path.basename(file).startsWith('geist'))) < 140 * 1024);
  const families = new Set(files.map((file) => path.basename(file).replace(/(?:-italic)?-(?:latin|latin-ext|vietnamese|cyrillic)\.woff2$/, '')));
  assert.deepEqual([...families].sort(), ['geist', 'geist-mono', 'google-sans-code', 'hanken-grotesk', 'public-sans', 'reddit-mono', 'source-serif-4']);
  for (const family of families) assert.match(read(`styles/fonts/OFL-${family}.txt`), /SIL Open Font License/i);
});

test('a palette with a face of its own brings it along, with the Vietnamese letters', () => {
  const later = read('styles/shape-palettes.css');
  const brought = [...(read('styles/palettes.css') + later).matchAll(/--theme-\w+: ([^,;]+)/g)].map(([, first]) => first!);
  assert.ok(brought.length > 1);
  // The one the computer itself speaks in has them everywhere; a serif by name alone is another on every computer, and Chrome knows no `ui-serif`.
  for (const face of brought.filter((name) => name !== 'ui-sans-serif'))
    assert.match(read(tokens) + later, new RegExp(`font-family: ${face}; src: url\\("\\./fonts/[^"]+-vietnamese\\.woff2"`), face);
});

test('whatever is loaded only when it is wanted brings its texts along, and is asked for again when the line loses it', () => {
  const later = globSync('**/*.{ts,tsx}', { cwd: web, exclude: (file) => /^(?:dist|tests)$/.test(path.basename(file)) }).filter((file) => !/show|try/.test(path.basename(file)))
    .flatMap((file) => [...read(file).matchAll(/^.*?\bimport\('(\.[^']+\.tsx?)'\)(?:, (\d)\))?/gm)].map(([line, its, part = '2']) => ({ file, line, its: path.join(path.dirname(file), its!), part: Number(part) })));
  assert.ok(later.length > 20);
  assert.deepEqual(later.filter(({ line, its }) => !/\blate\(\(\) => /.test(line) && saidWith(its).length > 0).map(({ file, its }) => `${file}: ${its}`), []);
  // One that names a part waits for no text after it, so it may say none.
  const parts = apart();
  assert.deepEqual(later.flatMap(({ file, its, part }) => saidWith(its).filter((key: string) => parts.slice(part + 1).some((keys: string[]) => keys.includes(key))).map((key: string) => `${file}: ${its} says ${key}`)), []);
});

test('the web makes no JSON schema: its build leaves out what zod has for that (`vite.config.ts`)', () => {
  const files = globSync('{web,protocol}/**/*.{ts,tsx}', { cwd: path.join(web, '..'), exclude: (file) => /^(?:dist|tests)$/.test(path.basename(file)) });
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((file) => /jsonSchema/i.test(read(path.join('..', file)))), []);
});

test('a text comes with the part of the web that says it, and none is lost', () => {
  const keys = ['a.one', 'a.two', 'b.kind.x', 'b.kind.y', 'b.kindly', 'c.d.e', 'c.d.f'];
  const asks = (code: string) => askedIn(code, keys);
  assert.deepEqual(asks("t('a.one') + t(isIt ? 'x' : \"a.two\")"), ['a.one', 'a.two']);
  assert.deepEqual(asks('t(`b.kind.${kind}`)'), ['b.kind.x', 'b.kind.y']);
  assert.deepEqual(asks('t(`b.kind${kind}`)'), ['b.kind.x', 'b.kind.y', 'b.kindly']);
  assert.deepEqual(asks('t(`c.${one}.f`)'), ['c.d.f']);
  assert.deepEqual(asks('t(`c.${one}.${two}`)'), ['c.d.e', 'c.d.f']);
  assert.deepEqual(asks("const names = 'c.d.'; import './a.one.ts';"), ['c.d.e', 'c.d.f']);
  const [first, talk, rest] = apart();
  assert.ok(first!.includes('list.find') && talk!.includes('act.middleComes') && rest!.includes('settings.credits.name'));
  assert.equal(new Set([...first!, ...talk!, ...rest!]).size, first!.length + talk!.length + rest!.length);
  // Heavy, and seen only after a press or with the talk: an import from the first page would bring them back into it.
  const later = talkFiles();
  assert.deepEqual(['chat/queue.tsx', 'list/chat-menu.tsx', 'list/finder-hits.tsx', 'list/usage-panel.tsx'].filter((file) => !later.has(path.join(web, file))), []);
  // What it may weigh is for `package.test.ts` to say.
  assert.ok(first!.length < rest!.length * 0.6, `${first!.length} of ${rest!.length}`);
});
