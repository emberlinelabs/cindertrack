import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { knownCode, strangersIn } from '../licences.mjs';
import { forNpm } from '../npm-readme.mjs';
import { heaviest } from './weights.ts';

const root = path.join(import.meta.dirname, '..');
const folder = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'cindertrack package ')));
after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
const copy = path.join(folder, 'copy');
// A copy, so that nothing is built where somebody works. What is packed must not hang on anything else being there.
fs.cpSync(root, copy, { recursive: true, filter: (from) => !['node_modules', 'dist', 'desktop', '.git'].includes(path.basename(from)) });
fs.symlinkSync(path.join(root, 'node_modules'), path.join(copy, 'node_modules'), 'junction');

/** In a real browser: the worker is taken, and shows what is pushed to it. */
async function rings(address: string): Promise<void> {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const context = await browser.newContext({ permissions: ['notifications'] });
    const page = await context.newPage();
    const said: string[] = [];
    page.on('console', (line) => line.type() === 'error' && said.push(line.text()));
    const line = await context.newCDPSession(page);
    const registered = new Promise<string>((resolve) => line.on('ServiceWorker.workerVersionUpdated', ({ versions }) => versions.forEach((one) => one.status === 'activated' && resolve(one.registrationId))));
    await line.send('ServiceWorker.enable');
    await page.goto(address);
    const registrationId = await Promise.race([registered, page.waitForEvent('console', { predicate: (line) => line.text().startsWith('Rings cannot work here'), timeout: 60_000 }).then((line) => assert.fail(line.text()))]);
    await line.send('ServiceWorker.deliverPushMessage', { origin: address, registrationId, data: JSON.stringify({ title: 'A chat', body: 'It is ready', tag: 'c', chatId: 'c' }) });
    const shown = await page.waitForFunction(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body, data }) => ({ title, body, data }))[0]);
    assert.deepEqual(await shown.jsonValue(), { title: 'A chat', body: 'It is ready', data: { chatId: 'c', goalId: null } });
    assert.deepEqual(said.filter((text) => /Rings/.test(text)), []);
  } finally {
    await browser.close();
  }
}

test('the packed file runs by itself and holds nothing of this computer', { skip: process.platform === 'win32' }, async (t) => {
  const { stdout } = await promisify(execFile)('npm', ['pack', '--json', '--pack-destination', folder], { cwd: copy, maxBuffer: 1e8 });
  const packed = path.join(folder, Object.values<any>(JSON.parse(stdout.slice(stdout.search(/^[[{]/m))))[0].filename);
  execFileSync('tar', ['-xzf', packed, '-C', folder]);
  const its = path.join(folder, 'package');
  const files = fs.readdirSync(its, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => path.join(file.parentPath, file.name));
  const names = files.map((file) => path.relative(its, file));
  assert.deepEqual(names.filter((name) => /(^|\/)tests?\/|\.test\.|\.map$|\.tsx$|packages\.json(\.\w+)?$/.test(name)), []);
  assert.deepEqual([...new Set(names.map((name) => name.split('/')[0]))].sort(), ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES', 'built.mjs', 'cindertrack.mjs', 'dist', 'docs', 'newest.mjs', 'package.json', 'skills', 'start.mjs', 'web']);
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    for (const own of [homedir(), folder, `/${userInfo().username}/`]) assert.equal(bytes.includes(own), false, `${file} names ${own}`);
    if (file.endsWith('.png')) assert.doesNotMatch(bytes.toString('latin1'), /tEXt|iTXt|zTXt|eXIf/, file);
  }
  // npm shows this one, and the copy has ours again.
  const [ours, shown, after] = [path.join(root, 'README.md'), path.join(its, 'README.md'), path.join(copy, 'README.md')].map((file) => fs.readFileSync(file, 'utf8'));
  assert.equal(shown, forNpm(ours!));
  assert.equal(after, ours);
  // What the first page brings with it, with its texts in the language that says it longest: 250 KB, for good.
  const page = fs.readFileSync(path.join(its, 'web/dist/index.html'), 'utf8');
  const first = [...page.matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)].map(([, file]) => file!);
  // Named after what is in it, so that the browser keeps it.
  assert.deepEqual(first.filter((file) => !file.startsWith('assets/')), []);
  const weighs = (file: string) => fs.statSync(path.join(its, 'web/dist', `${file}.br`)).size / 1024;
  const texts = fs.globSync('assets/words-0-*.js', { cwd: path.join(its, 'web/dist') }).sort((a, b) => weighs(b) - weighs(a));
  assert.ok(first.length > 3 && texts.length > 1);
  const all = [...first, texts[0]!];
  const weight = all.reduce((sum, file) => sum + weighs(file), 0);
  if (weight > 250) assert.fail(`The first page is ${weight.toFixed(0)} KB, and may be 250: ${all.map((file) => `${path.basename(file)} ${weighs(file).toFixed(0)}`).join(', ')}.\nThe heaviest in it:\n${await heaviest(copy)}\nWhat is not seen at first comes later: web/frame/pieces.tsx.`);
  // The mark and its word are drawn before any style of ours is there, or a slow line would show an empty page.
  assert.match(page, /<div id="begins"[^]*data-vi="Đang tải…"[^]*<link rel="stylesheet"/);
  assert.doesNotMatch(page.split('<body>')[0]!, /<link rel="stylesheet"/);
  // A browser takes the worker that rings on a phone only as one file of its own, and so it does what runs before the page: each script outside of `assets/` or not a module.
  const plain = [...page.matchAll(/<script(?![^>]*\btype="module")[^>]*\ssrc="\/([^"]+)"/g)].map(([, file]) => file!);
  const alone = [...new Set([...plain, ...fs.globSync('*.js', { cwd: path.join(its, 'web/dist') })])];
  assert.ok(alone.includes('rings.js') && plain.length === 1, alone.join());
  for (const file of alone) assert.doesNotMatch(fs.readFileSync(path.join(its, 'web/dist', file), 'utf8'), /(?:^|[;}\s])(?:import|export)\b\s*["'({*\w]/, file);
  // Not what a list says, but what stands in the file that goes out.
  assert.deepEqual(strangersIn(files, knownCode(fs.globSync('{dist/*,web/dist}/packages.json', { cwd: copy }).flatMap((file) => JSON.parse(fs.readFileSync(path.join(copy, file), 'utf8'))))), []);
  const notices = fs.readFileSync(path.join(its, 'THIRD-PARTY-NOTICES'), 'utf8');
  // Of the core, the page, a worker of the page, a style sheet, a font, and what npm installs beside it.
  for (const one of ['ws', 'react', 'shiki', 'tailwindcss', 'playwright-core']) assert.match(notices, new RegExp(`^${one} \\d\\S* \\(`, 'm'));
  assert.match(notices, /SIL OPEN FONT LICENSE/i);

  // As npm would, but without the network: only what package.json names stands beside it.
  const place = path.join(folder, 'elsewhere/node_modules');
  fs.mkdirSync(place, { recursive: true });
  fs.renameSync(its, path.join(place, 'cindertrack'));
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(place, 'cindertrack/package.json'), 'utf8'));
  for (const name of Object.keys(dependencies)) fs.cpSync(path.join(root, 'node_modules', name), path.join(place, name), { recursive: true });
  const env = { PATH: process.env.PATH, HOME: folder, CINDERTRACK_HOME: path.join(folder, 'data'), CINDERTRACK_PORT: '0' };
  const command = path.join(place, 'cindertrack/cindertrack.mjs');
  const core = spawn(process.execPath, [command, 'start', '--json'], { env, cwd: folder, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => core.kill('SIGKILL'));
  const { address } = JSON.parse(String((await once(core.stdout, 'data'))[0]));
  assert.match(await (await fetch(address)).text(), /<script type="module"/);
  await rings(address);
  // The command that agents have in their shell, where no Node need be in the PATH.
  const forAgents = path.join(folder, 'data/commands/cindertrack');
  const answer = await promisify(execFile)(forAgents, ['goal', 'ready'], { env: { CINDERTRACK_TOOLS: 'http://127.0.0.1:1/mcp', CINDERTRACK_TOKEN: 'x' } }).catch((failed) => failed);
  assert.match(answer.stdout, /does not answer/, answer.stderr);
  await promisify(execFile)(process.execPath, [command, 'stop'], { env });
  if (core.exitCode === null) await once(core, 'exit');
  assert.equal(core.exitCode, 0);
});
