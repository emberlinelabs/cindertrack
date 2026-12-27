// Three small projects somebody could have, with a history of their own and a server they push to: a bare repository beside them.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Files = Record<string, string>;
/** `days` before the start of the world. */
interface Commit { days: number; says: string; files: Files }

export const timetable = JSON.stringify([
  ['06:40', 'Gull Island', 'A'], ['07:15', 'Old Mill', 'B'], ['08:05', 'Gull Island', 'A'], ['09:30', 'Saltby', 'C'], ['11:00', 'Old Mill', 'B'], ['12:45', 'Gull Island', 'A'],
  ['14:10', 'Saltby', 'C'], ['16:20', 'Old Mill', 'B'], ['17:55', 'Gull Island', 'A'], ['19:30', 'Saltby', 'C'], ['21:15', 'Old Mill', 'B'], ['23:50', 'Gull Island', 'A'],
].map(([time, to, pier]) => ({ time, to, pier })), null, 2) + '\n';

const slowDepartures = `import { readRows } from './rows.js';

/** The next boats from a pier, the soonest first. */
export function nextDepartures(pier, now, count = 5) {
  return readRows()
    .filter((row) => row.pier === pier)
    .filter((row) => row.time >= now)
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(0, count);
}
`;
export const quickDepartures = `import { rowsOf } from './by-pier.js';

/** The next boats from a pier, the soonest first. */
export function nextDepartures(pier, now, count = 5) {
  const rows = rowsOf(pier);
  let from = 0;
  let to = rows.length;
  // The rows of a pier are in order already, so half of them can be left out at every step.
  while (from < to) {
    const middle = (from + to) >> 1;
    if (rows[middle].time < now) from = middle + 1;
    else to = middle;
  }
  return rows.slice(from, from + count);
}
`;
export const byPier = `import { readRows } from './rows.js';

let piers;

/** The timetable by pier, put in order once and kept until the file changes. */
export function rowsOf(pier) {
  piers ??= Map.groupBy(readRows().toSorted((a, b) => a.time.localeCompare(b.time)), (row) => row.pier);
  return piers.get(pier) ?? [];
}
export const forget = () => (piers = undefined);
`;

const harbour: Commit[] = [
  { days: 34, says: 'A board that shows the next boats', files: {
    'package.json': JSON.stringify({ name: 'harbour-board', type: 'module', private: true, scripts: { test: 'node --test', start: 'node src/server.js' } }, null, 2) + '\n',
    'README.md': '# Harbour board\n\nThe screen on the quay: which boat leaves next, from which pier.\n',
    '.gitignore': 'node_modules\n*.log\n',
    'data/timetable.json': timetable,
    'src/rows.js': "import { readFileSync } from 'node:fs';\n\nexport const count = { read: 0 };\n\nexport function readRows() {\n  const rows = JSON.parse(readFileSync(new URL('../data/timetable.json', import.meta.url), 'utf8'));\n  count.read += rows.length;\n  return rows;\n}\n",
    'src/departures.js': slowDepartures,
    'test/departures.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { nextDepartures } from '../src/departures.js';\n\ntest('the soonest boat comes first', () => {\n  assert.deepEqual(nextDepartures('A', '08:00', 2).map(({ time }) => time), ['08:05', '12:45']);\n});\n\ntest('after the last boat there is none', () => {\n  assert.deepEqual(nextDepartures('B', '22:00'), []);\n});\n",
  } },
  { days: 21, says: 'Serve the board as a page', files: {
    'src/page.js': "import { nextDepartures } from './departures.js';\n\nexport function page(pier, now) {\n  const rows = nextDepartures(pier, now).map(({ time, to }) => `<tr><td>${time}<td>${to}`);\n  return `<!doctype html><title>Pier ${pier}</title><table>${rows.join('')}</table>`;\n}\n",
    'src/server.js': "import { createServer } from 'node:http';\nimport { page } from './page.js';\n\nconst now = () => new Date().toTimeString().slice(0, 5);\ncreateServer((request, response) => {\n  const pier = new URL(request.url, 'http://quay').searchParams.get('pier') ?? 'A';\n  response.setHeader('content-type', 'text/html; charset=utf-8').end(page(pier, now()));\n}).listen(process.env.PORT ?? 8080);\n",
  } },
  { days: 9, says: 'Count the rows a request reads', files: {
    'bench/rows.js': "// How many rows of the timetable a hundred requests read, as on a market day.\nimport { nextDepartures } from '../src/departures.js';\nimport { count } from '../src/rows.js';\n\nfor (let i = 0; i < 100; i++) nextDepartures('ABC'[i % 3], '12:00');\nconsole.log(count.read);\n",
  } },
];

const ledger: Commit[] = [
  { days: 58, says: 'Keep a list of seeds in a file', files: {
    'package.json': JSON.stringify({ name: 'seed-ledger', type: 'module', private: true, bin: { seeds: 'seeds.js' }, scripts: { test: 'node --test' } }, null, 2) + '\n',
    'README.md': '# Seed ledger\n\nWhat is in the seed box, and for how long it is still good.\n\n```sh\nseeds list\n```\n',
    'seeds.csv': 'name,packed,keeps\ncarrot,2024-02,3\nparsnip,2025-01,1\npea,2023-11,4\nbasil,2025-03,5\n',
    'src/read.js': "import { readFileSync } from 'node:fs';\n\nexport function readSeeds(file) {\n  const [head, ...lines] = readFileSync(file, 'utf8').trim().split('\\n');\n  const names = head.split(',');\n  return lines.map((line) => Object.fromEntries(line.split(',').map((value, i) => [names[i], value])));\n}\n",
    'seeds.js': "#!/usr/bin/env node\nimport { readSeeds } from './src/read.js';\n\nfor (const { name, packed } of readSeeds('seeds.csv')) console.log(`${name.padEnd(12)} ${packed}`);\n",
    'test/read.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { readSeeds } from '../src/read.js';\n\ntest('a line becomes a seed', () => {\n  assert.deepEqual(readSeeds('seeds.csv')[0], { name: 'carrot', packed: '2024-02', keeps: '3' });\n});\n",
  } },
  { days: 12, says: 'Say how to run it without installing', files: { 'README.md': '# Seed ledger\n\nWhat is in the seed box, and for how long it is still good.\n\n```sh\nnode seeds.js\n```\n' } },
];

/** A kite over a field, in three moods. */
export const kite = (sky: string, field: string, cloth: [string, string], x: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600">
<rect width="960" height="600" fill="${sky}"/><path d="M0 470Q240 400 480 455T960 430V600H0Z" fill="${field}"/>
<path d="M${x} 90l110 130-110 190-110-190Z" fill="${cloth[0]}"/><path d="M${x} 90l110 130H${x - 110}Z" fill="${cloth[1]}"/>
<path d="M${x} 90V410M${x - 110} 220h220" stroke="${field}" stroke-width="4"/><path d="M${x} 410q-60 60-20 110t-60 70" fill="none" stroke="${field}" stroke-width="4"/>
</svg>
`;
const kites: Commit[] = [
  { days: 40, says: 'A page about folding kites', files: {
    'index.html': '<!doctype html>\n<html lang="en">\n<title>Paper kites</title>\n<link rel="stylesheet" href="style.css">\n<h1>Paper kites</h1>\n<p>One sheet, two sticks, an afternoon.</p>\n<a href="diamond.html">The diamond</a>\n<a href="sled.html">The sled</a>\n</html>\n',
    'style.css': 'body { font: 18px/1.6 Georgia, serif; max-width: 40rem; margin: 3rem auto; }\nfooter { color: #777; }\n',
    'diamond.html': '<!doctype html>\n<title>The diamond</title>\n<h1>The diamond</h1>\n<img src="img/diamond.svg" alt="">\n',
    'sled.html': '<!doctype html>\n<title>The sled</title>\n<h1>The sled</h1>\n<img src="img/sled.svg" alt="">\n',
    'img/diamond.svg': kite('#dfe9ef', '#7d9471', ['#c8553d', '#e8a87c'], 480),
    'img/sled.svg': kite('#e9e4d8', '#8a8f6a', ['#3f6c8f', '#8fb8d0'], 420),
  } },
  { days: 15, says: 'Bigger type for reading outdoors', files: { 'style.css': 'body { font: 20px/1.6 Georgia, serif; max-width: 40rem; margin: 3rem auto; }\nfooter { color: #777; }\n' } },
];

export const projects = { 'harbour-board': harbour, 'seed-ledger': ledger, 'paper-kites': kites };
export type ProjectName = keyof typeof projects;

export function writeProjects(work: string, servers: string, start: number, environment: NodeJS.ProcessEnv): void {
  for (const [name, commits] of Object.entries(projects)) {
    const folder = path.join(work, name);
    const server = path.join(servers, `${name}.git`);
    mkdirSync(folder, { recursive: true });
    const git = (more: NodeJS.ProcessEnv, ...words: string[]) => execFileSync('git', words, { cwd: folder, env: { ...environment, ...more }, stdio: 'pipe' });
    git({}, 'init', '-q', '-b', 'main');
    for (const { days, says, files } of commits) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        writeFileSync(path.join(folder, file), text);
      }
      const at = `${Math.round(start / 1000 - days * 86_400)} +0000`;
      git({}, 'add', '-A');
      git({ GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, 'commit', '-q', '-m', says);
    }
    git({}, 'init', '-q', '--bare', '-b', 'main', server);
    git({}, 'remote', 'add', 'origin', server);
    git({}, 'push', '-q', '-u', 'origin', 'main');
  }
}
