// How fast and how heavy CinderTrack is with the chats of a year: `npm run measure`. With `-- --against <commit>` that one is measured too, by turns with
// this one, on the same computer. It never touches the data, the agents or the settings of whoever starts it, and leaves nothing but `last.json` and its numbers in the READMEs.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import type { Size } from './home.ts';
import type { Numbers } from './once.ts';
import { middle } from './page.ts';
import { writeNumbers } from './numbers.ts';

const root = path.join(import.meta.dirname, '../..');
export const limits: Record<string, number> = JSON.parse(readFileSync(path.join(import.meta.dirname, 'limits.json'), 'utf8'));

/** What each number is, for the table. */
export const names: Record<string, [name: string, unit: string]> = {
  start: ['The core started, until it answers', 'ms'],
  'list-first': ['The list on a phone, first opening', 'ms'],
  'list-again': ['The list on a phone, second opening', 'ms'],
  'long-chat': ['A chat of 10,000 rows on a phone, from the press', 'ms'],
  word: ["From an agent's word to the screen, 95 of 100", 'ms'],
  letter: ['A letter in the message box, 95 of 100', 'ms'],
  frame: ['A frame while a long chat is scrolled, 95 of 100', 'ms'],
  find: ['A search through everything, 95 of 100', 'ms'],
  silence: ['The longest the core answers nobody, agents at work', 'ms'],
  delete: ['The same, while a chat of 500 MB is deleted for good', 'ms'],
  clearing: ['The same, while its file is made smaller after it', 'ms'],
  'memory-core': ['Memory of the core', 'MB'],
  'memory-runner': ["Memory of an agent's keeper", 'MB'],
  'memory-page': ['Memory of the page', 'MB'],
  'rest-processor': ['At rest with 20 chats open, of one processor', '%'],
  'rest-writes': ['Files written at rest, of which one says when a device was last seen', ''],
  'line-hour': ['Over the line in an hour, the list on a phone', 'MB'],
};

export interface Row { name: string; value: number; spread: number; limit: number; saw: string; before?: number; verdict: 'good' | 'over' | 'worse' }

/** The middle of all runs. Worse than before is only what is more than 15 % and more than the runs of one version differ among themselves. */
export function judge(now: Numbers[], before: Numbers[] = []): Row[] {
  return Object.keys(names).filter((name) => now[0]![name]).map((name) => {
    const [its, old] = [now, before].map((runs) => runs.flatMap((one) => (one[name] ? [one[name].value] : []))) as [number[], number[]];
    const wide = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0);
    const [value, was] = [middle(its), old.length ? middle(old) : undefined];
    const spread = Math.round(Math.max(wide(its), wide(old)) * 10) / 10;
    const isWorse = was !== undefined && value > was * 1.15 && value - was > spread;
    return { name, value, spread, limit: limits[name]!, saw: now[0]![name]!.saw, ...(was !== undefined && { before: was }), verdict: isWorse ? 'worse' : value > limits[name]! ? 'over' : 'good' };
  });
}

function table(rows: Row[]): string {
  const lines = rows.map(({ name, value, spread, limit, saw, before, verdict }) => {
    const [text, unit] = names[name]!;
    return `| ${text} | ${value} ${unit} | ${before === undefined ? '' : `${before} ${unit} | `}${spread} | ${limit} | ${verdict === 'good' ? '' : verdict} | ${saw} |`;
  });
  const withBefore = rows[0]?.before !== undefined;
  return [`| | Now | ${withBefore ? 'Before | ' : ''}Spread | Limit | | It saw |`, `|---|---|${withBefore ? '---|' : ''}---|---|---|---|`, ...lines].join('\n');
}

/** Changes whenever what makes the home, or the shape of the store, does. */
function markOf(tree: string): string {
  const hash = createHash('sha256');
  const store = path.join(tree, 'core/store');
  for (const file of [path.join(tree, 'tests/measure/home.ts'), ...readdirSync(store).filter((name) => name.endsWith('.ts')).sort().map((name) => path.join(store, name))]) hash.update(readFileSync(file));
  return hash.digest('hex').slice(0, 12);
}

async function main(): Promise<void> {
  const { values: { against, runs, size, keep } } = parseArgs({ options: { against: { type: 'string' }, runs: { type: 'string' }, size: { type: 'string', default: 'year' }, keep: { type: 'boolean', default: false } } });
  const count = Number(runs ?? (against ? 5 : 1));
  const top = keep ? path.join(tmpdir(), 'cindertrack-measure') : mkdtempSync(path.join(tmpdir(), 'cindertrack-measure-'));
  mkdirSync(top, { recursive: true, mode: 0o700 });
  const places: string[] = [];
  let running: ChildProcess | null = null;
  let isOver = false;
  const clear = () => {
    for (const place of places) execFileSync('git', ['worktree', 'remove', '--force', place], { cwd: root, stdio: 'ignore' });
    places.length = 0;
    if (!keep) return rmSync(top, { recursive: true, force: true, maxRetries: 5 });
    const [size] = execFileSync('du', ['-sh', top], { encoding: 'utf8' }).split('\t');
    console.error(`The made-up home stays in ${top}:${size}. Without --keep it goes.`);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
    isOver = true;
    // It ends what it has begun itself, and then this goes on to `finally`.
    running?.kill('SIGTERM');
  });
  const once = (tree: string) => new Promise<Numbers>((resolve, reject) => {
    if (isOver) return reject(new Error('Ended from outside'));
    const mark = path.join(top, markOf(tree));
    for (const old of readdirSync(top)) if (keep && places.length === 0 && old !== path.basename(mark)) rmSync(path.join(top, old), { recursive: true, force: true });
    mkdirSync(mark, { recursive: true });
    const child = (running = spawn('nice', ['-n', '5', process.execPath, path.join(tree, 'tests/measure/once.ts'), mark, size], { stdio: ['ignore', 'pipe', 'inherit'] }));
    let said = '';
    child.stdout!.on('data', (text) => (said += text));
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(said)) : reject(new Error(`A run ended with ${code}`))));
  });

  try {
    const trees = [root];
    if (against) {
      const place = path.join(top, 'before');
      execFileSync('git', ['worktree', 'add', '--detach', '--force', place, against], { cwd: root, stdio: 'ignore' });
      places.push(place);
      const inside = path.join(place, path.relative(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim(), root));
      // Both are measured by the same measure and the same made-up agent.
      for (const name of ['tests/measure', 'adapters/testkit/scripted.ts']) cpSync(path.join(root, name), path.join(inside, name), { recursive: true });
      symlinkSync(path.join(root, 'node_modules'), path.join(inside, 'node_modules'));
      for (const part of ['build:web', 'build']) execFileSync('npm', ['run', part], { cwd: inside, stdio: 'ignore' });
      trees.push(inside);
    }
    const found: Numbers[][] = trees.map(() => []);
    for (let run = 0; run < count; run++) for (const [at, tree] of trees.entries()) {
      console.error(`Run ${run + 1} of ${count}${at ? `, ${against}` : ''}`);
      found[at]!.push(await once(tree));
    }
    const rows = judge(found[0]!, found[1]);
    console.log(table(rows));
    // What is asked for a comparison is not what a reader is told.
    if (size === 'year' && !against) {
      const last = { at: new Date().toISOString().slice(0, 10), computer: cpus()[0]!.model, load: Math.round(loadavg()[2]!), runs: count, numbers: Object.fromEntries(rows.map(({ name, value }) => [name, value])) };
      writeFileSync(path.join(import.meta.dirname, 'last.json'), `${JSON.stringify(last, null, 2)}\n`);
      writeNumbers(last);
    }
    if (rows.some(({ verdict }) => (against ? verdict === 'worse' : verdict !== 'good'))) process.exitCode = 1;
  } finally {
    clear();
  }
}

if (import.meta.main) await main();
