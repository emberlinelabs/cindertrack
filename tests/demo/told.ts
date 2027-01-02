// What the agents of the made-up world do, by the message they answer. Invented here, all of it.
import type { Output } from '../../protocol/events.ts';
import { order } from '../../protocol/orders.ts';
import type { Book, Line } from './agents.ts';
import { byPier, kite, quickDepartures } from './projects.ts';

let last = 0;
const id = () => `row${++last}-{n}`;

const say = (full: string, after = 5): Line => ({ type: 'words', itemId: id(), who: 'agent', full, after });
const act = (what: object, output: Output | undefined, seconds: number, state: 'ok' | 'failed' | 'refused' = 'ok'): Line[] => {
  const its = { type: 'act' as const, itemId: id(), act: what };
  return [{ ...its, state: 'running', after: 2 }, { ...its, state, ...(output && { output }), after: seconds }];
};
const run = (command: string, text: string, seconds = 3, exitCode = 0) => act({ kind: 'run', command }, { text, exitCode }, seconds, exitCode ? 'failed' : 'ok');
const reads = (...files: string[]) => files.flatMap((path) => act({ kind: 'read', path }, undefined, 1));
const search = (query: string, text: string) => act({ kind: 'search', query }, { text }, 1);
/** Whole texts; null takes a file away. */
const change = (files: Record<string, string | null>) => act({ kind: 'change', files: Object.entries(files).map(([path, text]) => ({ path, how: 'edit', text })) }, undefined, 6);
const plan = (...steps: [string, 'open' | 'doing' | 'done'][]) => act({ kind: 'plan', steps: steps.map(([text, state]) => ({ text, state })) }, undefined, 1);
const tool = (name: string, input: object = {}): Line => ({ step: 'tool', name, input: input as Record<string, unknown> });
/** Stands still until the world makes this file: `world.go(name)`. */
const hold = (name: string): Line => ({ step: 'go', file: `{world}/go/${name}` });
/** What a turn used, written to the cache for an hour. `context`: tokens of it that are full. */
const used = (context: number, { output = 2400, written = 5200, more = {} } = {}): Line => ({
  type: 'used', input: 1800, cacheRead: Math.round(context * 0.9), cacheWritten: written, output, cacheMs: 3_600_000, context: { used: context, size: 200_000, ...more },
});
/** What fills it, as Claude says that. */
const filled = { parts: [
  { kind: 'system', tokens: 3_100 }, { kind: 'tools', tokens: 11_800 }, { kind: 'mcp', tokens: 4_600, of: [{ name: 'figma', tokens: 3_400 }, { name: 'cindertrack', tokens: 1_200 }] },
  { kind: 'memory', tokens: 7_400, of: [{ name: 'harbour-board/CLAUDE.md', tokens: 5_900 }, { name: '.claude/CLAUDE.md', tokens: 1_500 }] }, { kind: 'skills', tokens: 900 }, { kind: 'messages', tokens: 30_200 },
], foldsAt: 167_000 };
/** `resetsAt` in hours from the start of the world: `world.ts` puts the time in. */
const limits = (short: [string, number], week: [string, number]): Line => ({
  type: 'limits', limits: [{ id: short[0], share: short[1], resetsAt: '{in 2.4}', blocked: false }, { id: week[0], share: week[1], resetsAt: '{in 76}', blocked: false }] as never,
});
const claudeLimits = (short: number, week: number) => limits(['five_hour', short], ['seven_day', week]);
const codexLimits = (short: number, week: number) => limits(['5h', short], ['7d', week]);
const turn = (...lines: (Line | Line[])[]): Line[] => [
  { type: 'turn-began', turnId: 'turn-{n}' }, { step: 'person' }, ...lines.flat(), { type: 'turn-over', turnId: 'turn-{n}', how: 'done' },
];

const rowsTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextDepartures } from '../src/departures.js';
import { count } from '../src/rows.js';

test('a second request reads nothing again', () => {
  nextDepartures('A', '08:00');
  const before = count.read;
  nextDepartures('B', '08:00');
  assert.equal(count.read, before);
});
`;
const expiry = `/** The last month in which a seed is still good, as \`2027-02\`. */
export function goodUntil({ packed, keeps }) {
  const [year, month] = packed.split('-');
  return \`\${Number(year) + Number(keeps)}-\${month}\`;
}

/** \`old\`, \`soon\` within three months, or \`good\`. */
export function stateOf(seed, today) {
  const months = (day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const left = months(goodUntil(seed)) - months(today);
  return left < 0 ? 'old' : left <= 3 ? 'soon' : 'good';
}
`;
const expiryTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goodUntil, stateOf } from '../src/expiry.js';

const pea = { name: 'pea', packed: '2023-11', keeps: '4' };

test('a seed is good for the years on its bag', () => assert.equal(goodUntil(pea), '2027-11'));

test('it warns three months before', () => {
  assert.equal(stateOf(pea, '2027-07-31'), 'good');
  assert.equal(stateOf(pea, '2027-08-01'), 'soon');
  assert.equal(stateOf(pea, '2027-12-01'), 'old');
});
`;
const listSeeds = `#!/usr/bin/env node
import { stateOf } from './src/expiry.js';
import { readSeeds } from './src/read.js';

const today = new Date().toISOString().slice(0, 10);
const words = { good: '', soon: 'use it soon', old: 'too old' };
for (const seed of readSeeds('seeds.csv')) console.log(\`\${seed.name.padEnd(12)} \${seed.packed}  \${words[stateOf(seed, today)]}\`.trimEnd());
`;
const tide = `const high = 6.2;

/** Hours to the next high water; two a day, 12 hours and 25 minutes apart. */
export function toHighWater(hours) {
  const apart = 12 + 25 / 60;
  return (((high - hours) % apart) + apart) % apart;
}
`;
const tideTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toHighWater } from '../src/tide.js';

test('at high water it is now', () => assert.equal(toHighWater(6.2), 0));
`;

export const wishes = {
  format: 'What do the three columns in the timetable mean, and which pier is C?',
  columns: 'Should the columns of seeds.csv get longer names?',
  footer: 'Try a darker footer and tell me whether it still reads well',
  midnight: 'After midnight the board is empty until the first boat. Why?',
  tide: 'Show on the board how long it is until high water',
  sheet: 'Which of my spreadsheet columns can we take over into the ledger?',
  morning: 'Look at what changed since yesterday and tell me in two sentences whether the board is fine.',
  links: 'Are there any dead links on the site?',
  expiry: 'The ledger should warn me three months before a seed gets too old',
  rows: 'On market days the board gets slow. Make a hundred requests read fewer than 100 rows of the timetable, and keep the tests green.',
  storm: 'How would you word a notice for a storm? Two lines at most.',
  picture: 'The front page needs a picture. Draw a few and let me choose.',
  captions: 'Give every kite picture a caption for people who cannot see it',
} as const;

const storm = `Short, with what to do first:

> **No boats after 14:00.** Storm from the west.
> Next news at 18:00, here and on channel 12.

The time stands first because people look for it from ten steps away. Leave out the force of the wind: it does not change what they do.`;

export const book: Book = {
  [wishes.format]: turn(reads('data/timetable.json'), say('Each row has the **time** it leaves, where it goes **to**, and its **pier**. Pier C is the one behind the ice house: only the boats to Saltby use it.')),
  [wishes.columns]: turn(reads('seeds.csv', 'src/read.js'), say('I would leave them. `packed` and `keeps` are short, the reader takes the names from the first line, and a longer name would only make the file wider.')),
  [wishes.footer]: turn(reads('style.css'), say('With `#555` the footer has a contrast of 7.5:1 on white, with today\'s `#777` it is 4.5:1. Both can be read; the darker one is easier outdoors. I have not changed the file.')),

  [wishes.midnight]: turn(
    reads('src/departures.js', 'src/server.js'),
    search('row.time >=', 'src/departures.js:7:    .filter((row) => row.time >= now)'),
    say(`The board compares times as words, and it only knows today:

\`\`\`js
.filter((row) => row.time >= now)
\`\`\`

At 23:51 the last boat has left, so nothing is \`>= now\` any more. The rows of tomorrow are never looked at. At 00:00 the clock starts again and all twelve are back.

Two ways out:

1. **Go on with tomorrow's rows** when fewer than five are left. Four lines, and the board is never empty.
2. **Say so**: "The next boat leaves at 06:40". One line, but only for the empty board.

I would take the first.`), used(31_000), claudeLimits(0.31, 0.18)),

  [wishes.tide]: turn(
    reads('src/page.js'), tool('goal_open', { title: 'High water on the board', wish: wishes.tide }),
    change({ 'src/tide.js': tide, 'test/tide.test.js': tideTest }), run('node --test', 'tests 3\npass 3\nfail 0'), tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_ready'),
    say('The time to high water is worked out in `src/tide.js`, with a test for the turn of the tide.'), used(38_000), claudeLimits(0.12, 0.24)),

  [wishes.sheet]: turn(
    reads('seeds.csv', 'src/read.js'),
    say(`Four of your seven columns fit, two need a rule, one has no place yet:

| Spreadsheet | Ledger | What happens |
|---|---|---|
| Name | \`name\` | as it is, in small letters |
| Bought | \`packed\` | only the month: \`2025-03\` |
| Good for (years) | \`keeps\` | as it is |
| Kind | – | left out, the name says it |
| Bags | – | needs a column \`bags\` |
| Shelf | – | needs a column \`shelf\` |
| Notes | – | commas would break the file |

Shall I add \`bags\` and \`shelf\`? The notes I would leave in the spreadsheet until the reader understands quotes.`), used(24_000), codexLimits(0.22, 0.35)),

  [wishes.morning]: turn(run('git log --since=yesterday --oneline', '4be1c07 High water on the board'), run('node --test', 'tests 3\npass 3\nfail 0'), say('One change since yesterday, the time to high water, and all three tests pass. The board is fine.')),
  [wishes.links]: turn(reads('index.html', 'diamond.html', 'sled.html'), run('grep -rhoE \'(href|src)="[^"]+"\' *.html | sort -u', 'href="diamond.html"\nhref="sled.html"\nhref="style.css"\nsrc="img/diamond.svg"\nsrc="img/sled.svg"'), say('No. All five links and pictures lead to files that are there.')),

  [wishes.expiry]: turn(
    reads('src/read.js', 'seeds.js'), tool('goal_open', { title: 'Warn before a seed gets too old', wish: wishes.expiry }),
    change({ 'src/expiry.js': expiry, 'test/expiry.test.js': expiryTest, 'seeds.js': listSeeds, 'README.md': '# Seed ledger\n\nWhat is in the seed box, and for how long it is still good.\n\n```sh\nnode seeds.js\n```\n\nThree months before a seed gets too old, its line says so.\n' }), run('node --test', 'tests 3\npass 3\nfail 0'),
    tool('goal_prove', { kind: 'tests', command: 'node --test' }),
    tool('helper_start', { task: 'Look closely at the month in which a warning begins.', name: 'second-look', role: 'reader' }), tool('helper_wait'),
    tool('goal_ready'),
    say(`\`node seeds.js\` now says **use it soon** from three months before the end, and **too old** after it. The months are counted in \`src/expiry.js\`; the file with your seeds is as it was.

Another agent has read it and looked hardest at the turn of the year. It found nothing wrong.`), used(46_000, { output: 9_000 }), codexLimits(0.41, 0.44)),
  '/month in which a warning begins/': turn(
    reads('src/expiry.js', 'test/expiry.test.js'), tool('goal_prove', { kind: 'read', text: 'The months are right, also over the turn of the year and for a seed that keeps only one. Nothing found.', found: 0, fixed: 0 }),
    say('The months are right, also over the turn of the year and for a seed that keeps only one. I found nothing.'), used(19_000)),

  [wishes.rows]: turn(
    reads('src/departures.js', 'src/rows.js', 'bench/rows.js'), run('node bench/rows.js', '1200'),
    tool('goal_open', { title: 'The board reads fewer rows', wish: wishes.rows, target: 'fewer than 100 rows for a hundred requests' }),
    say('Every request reads and sorts the whole timetable. I put the rows in order once, by pier, and then look only where the time can be.'),
    change({ 'src/by-pier.js': byPier, 'src/departures.js': quickDepartures, 'test/rows.test.js': rowsTest }),
    run('node --test', 'tests 3\npass 3\nfail 0'), tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_prove', { kind: 'measure', command: 'node bench/rows.js', target: '< 100' }),
    tool('helper_start', { task: 'Write tests for days with an odd timetable: no boats at all, and two at the same minute.', name: 'odd-days' }),
    tool('helper_start', { task: 'Find out whether the board notices when somebody edits the timetable while it runs.', name: 'edited-file' }),
    say(`A hundred requests now read **12 rows**, before it was 1,200:

| | Before | Now |
|---|---:|---:|
| Rows read | 1,200 | 12 |
| Times sorted | 100 | 1 |

\`\`\`js
export function rowsOf(pier) {
  piers ??= Map.groupBy(readRows().toSorted(byTime), (row) => row.pier);
  return piers.get(pier) ?? [];
}
\`\`\`

The tests pass. Two subagents look at what I might have missed: days with an odd timetable, and a file that is edited while the board runs.`), used(58_000, { output: 160_000, written: 900_000, more: filled }), claudeLimits(0.46, 0.41),
    plan(['Read the timetable once', 'done'], ['Look only at the rows of a pier', 'done'], ['Odd days, an edited file', 'doing']), hold('rows'), say('Both subagents are through.')),
  '/^Write tests for days with an odd timetable/': turn(
    reads('src/departures.js', 'test/departures.test.js'),
    change({ 'test/odd-days.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { nextDepartures } from '../src/departures.js';\n\ntest('a pier without boats has none', () => assert.deepEqual(nextDepartures('D', '08:00'), []));\n\ntest('a boat that leaves this minute is still shown', () => assert.equal(nextDepartures('C', '09:30')[0].time, '09:30'));\n" }),
    hold('odd-days'), act({ kind: 'run', command: 'node --test test/odd-days.test.js' }, undefined, 0)[0]!, hold('rows'), say('Two tests more: a pier without boats, and a boat that leaves this very minute. Both pass.'), used(21_000)),
  '/^Find out whether the board notices/': turn(reads('src/rows.js', 'src/by-pier.js'), act({ kind: 'run', command: 'node src/server.js' }, undefined, 0)[0]!, hold('rows'), say('It does not notice yet.')),

  [wishes.storm]: turn(say(storm), used(12_000)),

  [wishes.picture]: turn(
    reads('index.html', 'style.css'), tool('goal_open', { title: 'A picture for the front page', wish: wishes.picture }),
    change({ 'img/front-morning.svg': kite('#f3dfc8', '#6f7f5c', ['#b5432e', '#e39a63'], 640), 'img/front-noon.svg': kite('#cfe3ec', '#6d8a63', ['#2f5d7c', '#f0c05a'], 480), 'img/front-dusk.svg': kite('#33405c', '#1d2536', ['#e07a4f', '#f2c89b'], 320) }),
    say('I drew the same kite at three times of the day. They are the same size, so whichever you take, the page does not move.'),
    tool('goal_ask', { question: 'Which kite shall stand on the front page?', options: [{ label: 'Morning', picture: '{world}/home/work/paper-kites/img/front-morning.svg' }, { label: 'Noon', picture: '{world}/home/work/paper-kites/img/front-noon.svg' }, { label: 'Dusk', picture: '{world}/home/work/paper-kites/img/front-dusk.svg' }] }),
    used(27_000), claudeLimits(0.52, 0.42)),

  [wishes.captions]: turn(
    reads('diamond.html', 'sled.html'), say('Both pictures have an empty `alt`. I look at each before I write what is on it.'), reads('img/diamond.svg'), codexLimits(0.43, 0.45), used(16_000),
    act({ kind: 'read', path: 'img/sled.svg' }, undefined, 0)[0]!, hold('captions'), say('Both have a caption now.')),
};

/** What `paths.ts` asks for; the world itself says none of it. */
export const asked = {
  hello: 'Which boat leaves first in the morning?',
  allow: 'Put today\'s boats into boats.txt',
  refuse: 'Delete the timetable',
  long: 'Tell me the story of the harbour',
  goOn: 'Go on from there',
  choose: 'Which colour shall the board have?',
  goal: { desk: 'Say good morning at the top of the page', phone: 'Say good night at the bottom of the page' },
  laid: { desk: 'Say good afternoon at the top of the page', phone: 'Say good evening at the bottom of the page' },
  crew: 'Have two subagents look at the pages',
  own: 'Which pier is the busiest?',
  named: '@boat-check look at the page',
  round: 'Count the boats of today',
  killed: 'Read me the timetable aloud',
  late: 'Read this a moment after you begin',
  spent: 'Write the opening times for the winter',
  full: 'Count the boats of the whole year',
  tests: 'Run all the tests, and keep the board open meanwhile',
  // On another computer, over ssh alone (`over-ssh.ts`).
  there: 'Let three apples cost three times as much as one',
  counts: 'Count slowly to a hundred',
} as const;

const permission = (command: string, reason: string): Line => ({
  type: 'ask', askId: 'may-{n}', ask: { kind: 'permission', act: { kind: 'run', command }, fields: [{ name: 'command', value: command }], reason, choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] },
});
const wait: Line = { step: 'await', command: 'answer' };
/** Commands that go on behind the turn: what each is for, its line, and what it has printed. */
const behind = (...commands: [title: string, command: string, text: string][]): Line[] => {
  const all = commands.map((one) => ({ itemId: id(), one }));
  return [
    ...all.map(({ itemId, one: [, command, text] }): Line => ({ type: 'act', itemId, act: { kind: 'run', command }, state: 'running', output: { text } })),
    { type: 'background', items: all.map(({ itemId, one: [title] }) => ({ id: itemId, kind: 'command' as const, title, since: '{in 0}' as never, canStop: true, itemId })) },
  ];
};
/** An answer that comes piece by piece, each one once the world lets it. */
const pieces = (name: string, ...parts: string[]): Line[] => {
  const itemId = id();
  return parts.flatMap((add, i): Line[] => [...(i > 0 ? [hold(`${name}-${i}`)] : []), { type: 'words', itemId, who: 'agent', add }]);
};
/** A subagent of the agent's own, which has no chat: what it did stands among the rows of the one that called it. */
const calls = (title: string, wish: string, ...did: (Line | Line[])[]) => {
  const item = id();
  const called = (state: 'running' | 'ok'): Line => ({ type: 'act', itemId: item, act: { kind: 'helper', title, wish, agent: 'Explore' }, state });
  return { title, item, lines: [called('running'), ...did.flat().map((line) => ({ ...line, parent: item }) as Line)], over: called('ok') };
};
const [reader, counter] = [
  calls('How the rows are read', 'Read src/rows.js and src/departures.js. How often is the timetable read for one request?', reads('src/rows.js', 'src/departures.js'), say('Each request reads **1,200 rows** and sorts them again.\n\n- `nextDepartures`, once for each pier\n- `page`, once more for the heading')),
  calls('What the bench counts', 'Run the bench and say which pier is asked for most.', { type: 'act', itemId: 'count-{n}', act: { kind: 'run', command: 'node bench/rows.js' }, state: 'running' }),
];
const when = (answer: string, lines: Line[]): Line[] => lines.map((line) => ({ ...line, if: answer }));
/** A turn that a limit of the plan ends. */
const stopped = (...lines: Parameters<typeof turn>): Line[] => [...turn(...lines).slice(0, -1), { type: 'turn-over', turnId: 'turn-{n}', how: 'failed', error: { code: 'limit', text: 'The limit of the plan is reached.' } }];

/** Three goals of one evening, for the picture in which they land together. */
export const evening: { title: string; wish: string; files: Record<string, string> }[] = [
  { title: 'The last boat says so', wish: 'Say on the board when a boat is the last of its pier', files: {
    'src/last.js': "/** Whether no boat of its pier leaves after this one. */\nexport const isLast = (row, rows) => !rows.some((other) => other.pier === row.pier && other.time > row.time);\n",
    'test/last.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n\nimport { isLast } from '../src/last.js';\n\nconst rows = [{ pier: 'A', time: '06:40' }, { pier: 'A', time: '19:10' }, { pier: 'B', time: '21:00' }];\n\ntest('the last boat of a pier, whatever leaves elsewhere', () => assert.deepEqual(rows.map((row) => isLast(row, rows)), [false, true, true]));\n",
  } },
  { title: 'Late boats stand out', wish: 'Mark the boats that are late, with the new time beside the old one', files: {
    'src/late.js': "/** What the board says of a boat that leaves later than planned. */\nexport const late = ({ time, now }) => (now && now > time ? `${time} → ${now}` : time);\n",
    'test/late.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n\nimport { late } from '../src/late.js';\n\ntest('a late boat shows both times', () => {\n  assert.equal(late({ time: '06:40', now: '06:55' }), '06:40 → 06:55');\n  assert.equal(late({ time: '06:40' }), '06:40');\n});\n",
  } },
  { title: 'Letters for ten steps away', wish: 'Make the board readable from ten steps away', files: {
    'src/size.js': "/** The height of a letter, in millimetres, that can be read from so many metres. */\nexport const letterFor = (metres) => Math.ceil(metres * 4);\n",
    'test/size.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n\nimport { letterFor } from '../src/size.js';\n\ntest('ten steps are about seven metres', () => assert.equal(letterFor(7), 28));\n",
  } },
];
/** Uses more of the week than its goal may, for the picture of a cap. */
export const costly = { title: 'The board in four languages', wish: 'Show the board in the four languages of the ferries' };

/** Draws in the chat and looks at the page it changed, for the picture of both. The page is there once the world says so. */
export const quay = { title: 'The busiest hour', wish: 'When is the quay busiest on a market day? Show me, and make the board easy to read from afar', address: 'http://localhost:4087/' };
/** Five agents of five makers in one chat, for the picture of them on the site. All of them still work. */
export const market = { title: 'Ready for market day', wish: 'Saturday is market day. Get the board ready: let several agents look at it at once, each at one thing, and tell me what they find.' };
const marketDay: Book = {
  [market.wish]: turn(
    reads('src/page.js', 'src/departures.js', 'data/timetable.json'),
    say('Five things can go wrong on a market day, and none of them needs to wait for another. I give each to an agent of its own.'),
    tool('helper_start', { task: 'Measure how many rows a hundred requests read.', name: 'speed', provider: 'codex', model: 'gpt' }),
    tool('helper_start', { task: 'Check that the board can be read from ten steps away.', name: 'far-letters', provider: 'antigravity', model: 'gemini' }),
    tool('helper_start', { task: 'Put the words of the board into four languages.', name: 'languages', provider: 'opencode', model: 'glm' }),
    tool('helper_start', { task: 'Test the days with an odd timetable.', name: 'odd-days', provider: 'pi', model: 'local' }),
    tool('helper_start', { task: 'Show the new time beside the old one when a boat is late.', name: 'late-boats', provider: 'claude', model: 'sonnet' }),
    say('All five are at work. I put it together once the last one is through.'), used(52_000), claudeLimits(0.46, 0.41), hold('market'), say('All five are through.')),
  '/^Measure how many rows/': turn(
    reads('src/departures.js', 'src/rows.js'), run('node bench/rows.js', '1200'),
    say('Every request reads and sorts the whole timetable. I put the rows in order once, by pier.'),
    change({ 'src/by-pier.js': byPier, 'src/departures.js': quickDepartures }), run('node bench/rows.js', '12'),
    say(`A hundred requests now read **12 rows**:

| | Before | Now |
|---|---:|---:|
| Rows read | 1,200 | 12 |
| Times sorted | 100 | 1 |

- \`src/by-pier.js\` keeps the timetable by pier
- \`src/departures.js\` looks only where the time can be

Now the tests, to see that the board still shows the same boats.`), used(24_000), codexLimits(0.43, 0.45), act({ kind: 'run', command: 'node --test' }, undefined, 0)[0]!, hold('market'), say('They pass.')),
  '/^Check that the board can be read/': turn(reads('src/page.js'), change({ 'src/size.js': '/** The height of a letter, in millimetres, that can be read from so many metres. */\nexport const letterFor = (metres) => Math.ceil(metres * 4);\n' }), act({ kind: 'run', command: 'node --test test/size.test.js' }, undefined, 0)[0]!, hold('market'), say('Ten steps are about seven metres, so the letters have to be 28 mm high.')),
  '/^Put the words of the board/': turn(reads('src/page.js'), act({ kind: 'read', path: 'data/timetable.json' }, undefined, 0)[0]!, hold('market'), say('Done.')),
  '/^Test the days with an odd/': turn(reads('test/departures.test.js'), act({ kind: 'run', command: 'node --test' }, undefined, 0)[0]!, hold('market'), say('Done.')),
  '/^Show the new time beside/': turn(reads('src/page.js'), act({ kind: 'run', command: 'node src/server.js' }, undefined, 0)[0]!, hold('market'), say('Done.')),
};

const board = `import { nextDepartures } from './departures.js';

const style = 'body{margin:0;padding:44px 56px;background:#0d2433;color:#fff;font:600 37px/1.15 system-ui}h1{margin:0 0 20px;font-size:64px;letter-spacing:-.03em}table{width:100%;border-collapse:collapse}td{padding:9px 0;border-top:1px solid #ffffff2b}td:first-child{width:4em;color:#ffc163;font-variant-numeric:tabular-nums}td:last-child{text-align:right}';
export function page() {
  const boats = ['A', 'B', 'C'].flatMap((pier) => nextDepartures(pier, '00:00').map((boat) => ({ ...boat, pier })));
  const rows = boats.sort((a, b) => (a.time < b.time ? -1 : 1)).map(({ time, to, pier }) => \`<tr><td>\${time}<td>\${to}<td>\${pier}\`);
  return \`<!doctype html><title>Boats today</title><style>\${style}</style><h1>Boats today</h1><table>\${rows.join('')}</table>\`;
}
`;

export const greetings = { desk: 'Good morning', phone: 'Good night' } as const;
/** The same through a workflow of one's own. */
export const laid = { desk: 'Good afternoon', phone: 'Good evening' } as const;
const paths: Book = {
  [asked.hello]: turn(reads('data/timetable.json'), say('The boat to Gull Island, at **06:40** from pier A.'), used(9_000)),
  [asked.allow]: turn(permission('node today.js > boats.txt', 'It writes a file into your project.'), wait, when('yes', [...change({ 'boats.txt': '06:40 Gull Island\n07:15 Old Mill\n' }), say('The boats of today stand in `boats.txt`.')]), when('no', [say('Then I leave it.')])),
  [asked.refuse]: turn(permission('rm data/timetable.json', 'You asked for it to go.'), wait, when('yes', [...change({ 'data/timetable.json': null }), say('It is gone.')]), when('no', [say('Then the timetable stays as it is.')])),
  [asked.long]: turn(pieces('long', 'First there was only a sandbank. ', 'Then came the ice house. ', 'Then the ferry.')),
  [asked.goOn]: turn(say('After the ice house came the ferry, and with it the board.')),
  [asked.choose]: turn(
    { type: 'ask', askId: 'which-{n}', ask: { kind: 'question', questions: [{ id: 'colour', text: 'Which colour is easiest to read on the quay?', many: false, free: true, options: [{ id: 'amber', label: 'Amber on black' }, { id: 'white', label: 'White on blue' }] }] } }, wait,
    when('amber', change({ 'board.css': 'body { color: #ffb000; background: #000; }\n' })), when('white', change({ 'board.css': 'body { color: #fff; background: #123a5c; }\n' })), say('The board has its colour now, in `board.css`.')),
  ...Object.fromEntries((['desk', 'phone'] as const).map((name) => [asked.goal[name], turn(
    tool('goal_open', { title: greetings[name], wish: asked.goal[name] }), change({ [`src/${name}.js`]: `export const greeting = '${greetings[name]}';\n` }),
    tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_ready'), say('The greeting is there.'), used(14_000))])),
  ...Object.fromEntries((['desk', 'phone'] as const).map((name) => [asked.laid[name], turn(
    tool('goal_open', { title: laid[name], wish: asked.laid[name] }), change({ [`src/later-${name}.js`]: `export const greeting = '${laid[name]}';\n` }),
    tool('goal_ready'), tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_ready'), say('It waits for your word.'), used(14_000))])),
  ...Object.fromEntries(evening.map(({ title, wish, files }) => [wish, turn(
    tool('goal_open', { title, wish }), change(files), tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_ready'), say('It is there, with a test.'), used(17_000))])),
  [costly.wish]: turn(
    tool('goal_open', { title: costly.title, wish: costly.wish }), reads('src/page.js', 'data/timetable.json'), used(30_000), claudeLimits(0.52, 0.42), change({ 'src/words.js': "export const words = { en: 'pier', de: 'Pier', fr: 'quai', nl: 'steiger' };\n" }), used(90_000, { output: 1_800_000 }), claudeLimits(0.58, 0.48), hold('costly')),
  [quay.wish]: turn(
    reads('data/timetable.json', 'src/page.js'), used(22_000),
    tool('surface_put', {
      title: 'A market day on the quay',
      data: { hours: [[7, 7], [8, 12], [9, 14], [10, 11], [11, 6], [12, 4]].map(([hour, boats]) => ({ hour: `${hour}:00`, boats })) },
      drawing: [{ chart: '{/hours}', as: 'bar', x: 'hour', y: 'boats' }, { row: [{ text: '**9:00** is the busiest hour' }, { text: '54 boats by noon', tone: 'quiet' }] }, { button: 'Count a quiet day too' }],
    }),
    say('Nine, when the market opens. The letters on the board are larger now; I look at them here beside us.'),
    change({ 'src/page.js': board }), hold('quay'), tool('page_open', { address: quay.address, show: true }), tool('page_look'), hold('quay-seen')),
  '/^The person agreed to this command/': turn(tool('goal_prove', { kind: 'tests', command: 'node --test' }), tool('goal_ready'), say('The tests pass.')),
  [asked.crew]: turn(
    tool('helper_start', { task: 'Look at the page of the board.', name: 'page-look' }), tool('helper_start', { task: 'Ask which pier matters most.', name: 'pier-look' }), tool('helper_wait', { all: true }), say('Both have looked, and the pier is settled.')),
  [asked.own]: turn(
    reader.lines, counter.lines,
    { type: 'background', items: [reader, counter].map(({ title, item }) => ({ id: `task-${item}`, kind: 'helper' as const, title, since: '{in 0}' as never, canStop: true, itemId: item })) },
    tool('helper_start', { task: 'Look at the page of the board.', name: 'page-look' }), say('Two of my own look at the code, and a third one at the page.'),
    { ...permission('node bench/rows.js', 'To see which pier is asked for most.'), itemId: 'count-{n}' } as Line, wait, reader.over, counter.over, { type: 'background', items: [] }, tool('helper_wait'), say('Pier A, by far.')),
  [asked.named]: turn(tool('helper_start', { task: 'Look at the page of the board.', name: 'boat-check' }), tool('helper_wait', { all: true }), say('Both agree on the page.')),
  '/^Look at the page of the board/': turn(reads('src/page.js'), say('The page has a title and a table.')),
  '/^Ask which pier matters most/': turn(permission('node bench/rows.js', 'To see which pier is asked for most.'), wait, when('yes', [say('Pier A matters most.')]), when('no', [say('Then nobody knows.')])),
  [asked.round]: turn(say('Twelve boats leave today.')),
  [asked.killed]: turn(pieces('killed', 'Six forty, Gull Island. ', 'Seven fifteen, Old Mill. ', 'Eight oh five, Gull Island.')),
  [asked.late]: [{ type: 'turn-began', turnId: 'turn-{n}' }, hold('late-1'), { step: 'person' }, hold('late-2'), say('I have read it.', 0), { type: 'turn-over', turnId: 'turn-{n}', how: 'done' }],
  [asked.spent]: stopped(reads('src/page.js'), used(41_000)),
  [asked.full]: stopped(reads('data/timetable.json'), { type: 'limits', limits: [{ id: 'five_hour', share: 1, resetsAt: '{in 2.4}', blocked: true }] as never }),
  [asked.tests]: turn(
    behind(
      ['Run the tests of the board, then those of the page', 'cd ~/harbour-board && npm run build > /tmp/build.log; npm test > /tmp/board.log 2>&1', '✔ a boat leaves (3ms)\n[120/176]\n'],
      ['pytest -q', 'pytest -q', 'tests/test_piers.py ..   [  9%]\n'],
      ['Show the board while it changes', 'npm run dev -- --port 4100', 'ready\n'],
    ),
    say('The tests run, and the board is open beside them. I say what came of it once they are over.')),
  [order('limitOver')]: turn(say('Four thousand boats leave in a year.'), claudeLimits(0.02, 0.42)),
  [asked.there]: turn(
    say('I look at how the cart adds up first.', 0), tool('remote_find', { pattern: 'price' }), tool('remote_read', { path: 'src/cart.py' }),
    tool('remote_edit', { path: 'src/cart.py', old_string: 'item["price"]', new_string: 'item["price"] * item.get("count", 1)' }), tool('remote_run', { command: './test.sh' }),
    say('`total` now takes the price times the count of each item, and `./test.sh` passes.', 0)),
  [asked.counts]: turn(tool('remote_run', { command: 'i=0; while [ $i -lt 100 ]; do i=$((i+1)); echo $i; sleep 1; done' }), say('I have counted.', 0)),
};
Object.assign(book, paths, marketDay);
