// The one way to run many tests: one run at a time on this computer, a few files at once, after all other programs.
//   node tests/run.mjs               everything
//   node tests/run.mjs node|web      one half
//   node tests/run.mjs integration   those that start a core, a runner or an agent
//   node tests/run.mjs e2e           those that drive a real browser
//   node tests/run.mjs unit          all others
//   node tests/run.mjs deep          the files that kill the core, at each of its steps and not only at some
//   node tests/run.mjs changed       what the files that are not committed can reach; `changed main` takes in the branch since main
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(import.meta.dirname, '..');
const hello = 'cindertrack tests';
const posix = (file) => file.split(path.sep).join('/');

/** Resolves once no other run is at work; the system gives the place back however a run ends. `null`: something else has the port, nobody waits for it. */
export async function myTurn(port = 47_611, say = console.log) {
  for (let hasSaid = false; ;) {
    const server = net.createServer((line) => line.on('error', () => {}).write(hello));
    const isMine = await new Promise((resolve, reject) => {
      server.once('listening', () => resolve(true)).once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)));
      server.listen({ port, host: '127.0.0.1', exclusive: true });
    });
    if (isMine) return server;
    const isRun = await new Promise((resolve) => {
      let heard = '';
      net.connect(port, '127.0.0.1')
        .on('data', (part) => {
          heard += part;
          if (!hasSaid && heard === hello) say('Other tests are at work on this computer. These begin after them.');
          hasSaid ||= heard === hello;
          if (!hello.startsWith(heard)) resolve(false);
        })
        .on('error', () => {})
        // Gone before it said a word: it ended just then.
        .on('close', () => resolve(heard === '' || heard === hello));
    });
    if (!isRun) return null;
  }
}

const relative = /(?:from|import|import\(|new URL\()\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/**
 * The files among `tests` that reach one of `changed` over their imports.
 * shortcut: a program that is only started by its path is not followed; the whole suite, `all`, finds what that breaks.
 */
export function reaching(changed, tests, read = (file) => readFileSync(file, 'utf8')) {
  const wanted = new Set(changed);
  const next = new Map();
  const importsOf = (file) => {
    if (!next.has(file)) {
      let text = '';
      try { text = /\.(?:ts|tsx|mjs|js)$/.test(file) ? read(file) : ''; } catch { /* deleted: it leads nowhere */ }
      next.set(file, [...text.matchAll(relative)].map(([, to]) => path.resolve(path.dirname(file), to)));
    }
    return next.get(file);
  };
  return tests.filter((test) => {
    const seen = new Set([test]);
    for (const file of seen) {
      if (wanted.has(file)) return true;
      for (const one of importsOf(file)) seen.add(one);
    }
    return false;
  });
}

/** So many test files are over, and so many there are in all halves of this run. */
export const count = { over: 0, of: 0 };
/** In a log it says after each file how far the run is, `[120/176]`: neither Node nor Vitest tells there how many are still to come. At a screen Vitest draws over its own lines, and a line of ours would break them. */
export function run(words, files, env = process.env, say = process.stdout.isTTY ? () => {} : console.log) {
  return new Promise((resolve) => {
    let left = files;
    let hasBegun = false;
    const areOver = (some) => {
      if (some === 0) return;
      left -= some;
      count.over += some;
      say(`[${count.over}/${count.of}]`);
    };
    // Each file that is over is a message, from `each-file.mjs` or from Vitest (`vite.config.ts`). One that breaks before its first test sends none.
    // Vitest begins with how many there are: what is `related` it knows better than `reaching`.
    spawn(process.execPath, words, { cwd: root, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
      .on('message', (said) => {
        hasBegun = true;
        if (typeof said !== 'number') return areOver(Math.min(1, left));
        count.of += said - left;
        left = said;
      })
      .on('close', (code) => { if (hasBegun) areOver(left); resolve(code === 0); });
  });
}
const vitest = path.join(root, 'node_modules/vitest/vitest.mjs');
const webTests = () => globSync('web/**/*.test.{ts,tsx}', { cwd: root }).map(posix);
const nodeTests = () => globSync('**/*.test.ts', { cwd: root, exclude: (name) => /^(?:web|desktop|dist)$|(?:^|[\\/])(?:node_modules|target)$/.test(name) }).map(posix).sort();
/** They read the files of the others and import none of them. */
const readers = ['borders', 'documents', 'languages', 'rules'].map((name) => `tests/${name}.test.ts`);

/** The tests outside `web/` by what they need: a real browser (`e2e`), a core, a runner or an agent, real or played (`integration`), or none of these (`unit`). */
export function byKind() {
  const at = (file) => path.join(root, file);
  // The two tests start the core by a path from the root, which is not followed.
  const starters = ['core/core.ts', 'core/main.ts', 'core/chats/runner-door.ts', 'runner/main.ts', 'tests/build.test.ts', 'tests/new-agent.test.ts', ...globSync('adapters/*/tests/stand-in*.ts', { cwd: root })];
  // A type starts nothing; a program that is started by its path counts like an import.
  const read = (file) => readFileSync(file, 'utf8').replace(/^(?:import|export) type [^;]*;/gm, '').replace(/import\.meta\.dirname, '/g, "from './");
  const all = nodeTests();
  const starting = new Set(reaching(starters.map(at), all.filter((file) => !readers.includes(file)).map(at), read));
  return Object.groupBy(all, (file) => (/from 'playwright-core'/.test(readFileSync(at(file), 'utf8')) ? 'e2e' : starting.has(at(file)) ? 'integration' : 'unit'));
}

const webBuildTests = new Set(['browser', 'changes', 'door', 'files', 'kept', 'shells'].map((name) => `tests/${name}.test.ts`));
// Each takes about one core. The others are for the two workers of Vitest and for whoever sits there.
// On GitHub nobody sits there, and most of them wait more than they work.
const atOnce = process.env.CI ? 2 * os.availableParallelism() : Math.max(2, Math.min(6, Math.floor(os.availableParallelism() * 0.6)));
/** The slowest test takes 40 seconds. Without a limit one that waits for what never comes holds up all others, and the runs of others too. */
const limit = 180_000;
async function inNode(files) {
  // A file whose tests are over ends, also with a line or a timer left open: the limit counts only for tests.
  const words = ['--test', '--test-force-exit', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./tests/each-file.mjs', '--test-reporter-destination=stdout', `--test-concurrency=${atOnce}`, ...(process.env.CINDERTRACK_DEEP_TESTS ? [] : [`--test-timeout=${limit}`]), ...files];
  if (files.length === 0) return true;
  if (!files.some((file) => webBuildTests.has(file)) || process.env.CINDERTRACK_TEST_WEB) return run(words, files.length);
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'cindertrack-web-')));
  try {
    const { buildWeb } = await import('./built-web.ts');
    await buildWeb(folder);
    return await run(words, files.length, { ...process.env, CINDERTRACK_TEST_WEB: folder });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function changedSince(base) {
  const git = (...words) => execFileSync('git', words, { cwd: root, encoding: 'utf8' }).trim();
  const from = base ? git('merge-base', 'HEAD', base) : 'HEAD';
  const names = [...git('diff', '--name-only', '--relative', from).split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter(Boolean);
  if (names.length === 0) return console.log('Nothing has changed.'), true;
  const files = names.map((name) => path.join(root, name));
  const all = nodeTests();
  const reached = reaching(files, all.map((name) => path.join(root, name))).map((file) => posix(path.relative(root, file)));
  const chosen = [...new Set([...readers, ...reached])];
  console.log(`${names.length} changed files, ${chosen.length} of ${all.length} test files outside web/`);
  const ofWeb = names.filter((name) => /^(?:web|protocol)\//.test(name) && existsSync(path.join(root, name)));
  const related = ofWeb.length ? reaching(files, webTests().map((name) => path.join(root, name))).length : 0;
  count.of = chosen.length + related;
  const isRight = await inNode(chosen);
  return (ofWeb.length ? await run([vitest, 'related', '--run', '--passWithNoTests', ...ofWeb.map((name) => path.join(root, name))], related) : true) && isRight;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [what = 'all', base] = process.argv.slice(2);
  // For a machine of its own: `unit node` and `unit web` are the two halves of `unit`.
  const half = what === 'unit' ? base : undefined;
  if (!['all', 'node', 'web', 'unit', 'integration', 'e2e', 'deep', 'changed'].includes(what)) throw new Error(`There is no "${what}": all, node, web, unit, integration, e2e, deep or changed`);
  // An agent inside CinderTrack runs with those of that app: its data, its port, and that it is the desktop app.
  for (const name of ['CINDERTRACK_HOME', 'CINDERTRACK_PORT', 'CINDERTRACK_IN_APP']) delete process.env[name];
  const turn = await myTurn();
  // Whoever starts it lower than that may not be raised: the system refuses it.
  if (os.getPriority() < 10) os.setPriority(10);
  let isRight = true;
  if (what === 'changed') isRight = await changedSince(base);
  if (what === 'deep') {
    process.env.CINDERTRACK_DEEP_TESTS = '1';
    const deep = nodeTests().filter((file) => /from '[^']*\/deep\.ts'/.test(readFileSync(path.join(root, file), 'utf8')));
    count.of = deep.length;
    isRight = await inNode(deep);
  }
  const ofNode = ['all', 'node'].includes(what) ? nodeTests() : ['unit', 'integration', 'e2e'].includes(what) ? byKind()[what] : [];
  // In `web/` the name says what drives a browser, and nothing there starts a core.
  const ofWeb = { all: [], web: [], unit: ['--exclude', '**/*.browser.test.ts'], e2e: ['.browser.test.ts'] }[what];
  const inBrowser = (file) => file.endsWith('.browser.test.ts');
  const nodeCount = half === 'web' ? 0 : ofNode.length;
  const webCount = !ofWeb || half === 'node' ? 0 : webTests().filter((file) => (what === 'unit' ? !inBrowser(file) : what !== 'e2e' || inBrowser(file))).length;
  count.of += nodeCount + webCount;
  // Side by side, for a browser mostly waits.
  const halves = await Promise.all([half === 'web' || inNode(ofNode), ofWeb && half !== 'node' ? run([vitest, 'run', ...ofWeb], webCount) : true]);
  isRight &&= halves.every(Boolean);
  turn?.close();
  process.exit(isRight ? 0 : 1);
}
