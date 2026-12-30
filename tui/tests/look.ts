// Pictures of `ct` as a terminal shows it, from the real program on the made-up data of `world.ts`: `node tui/tests/look.ts <folder for the pictures> [name …]`.
// The program runs in a terminal of its own; what it writes is drawn by xterm.js in Chrome.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node-pty';
import { chromium } from 'playwright-core';
import { startsNothing } from './screen.ts';
import { openWorld } from './world.ts';

const root = path.join(import.meta.dirname, '../..');
const program = [process.env.CT ?? 'tui/target/release/ct', 'tui/target/debug/ct'].map((file) => path.resolve(root, file)).find((file) => { try { readFileSync(file); return true; } catch { return false; } })!;
if (!program) throw new Error('There is no ct yet: run "cargo build --release" in tui/');
const enter = '\r', tab = '\t', esc = '\x1b', palette = '\x0b';

interface Scene { cols?: number; rows?: number; look?: 'night' | 'day'; language?: string; keys: (string | number)[]; env?: Record<string, string> }
/** A number is a pause in milliseconds: this is for the eye, and no test. */
const scenes: Record<string, Scene> = {
  talk: { keys: [palette, 'smoother', 300, enter, 400] },
  'talk-day': { look: 'day', keys: [palette, 'smoother', 300, enter, 400] },
  working: { keys: [palette, 'whole', 300, enter, 700] },
  permission: { keys: [palette, 'conflicts', 300, enter, 700] },
  'permission-day': { look: 'day', keys: [palette, 'conflicts', 300, enter, 700] },
  goal: { keys: [palette, 'smoother', 300, enter, 300, palette, 'Goals of this', 300, enter, 300, '\x1b[B', enter, 600] },
  'goal-day': { look: 'day', keys: [palette, 'smoother', 300, enter, 300, palette, 'Goals of this', 300, enter, 300, '\x1b[B', enter, 600] },
  'talk-80': { cols: 80, rows: 24, keys: [palette, 'smoother', 300, enter, 400] },
  'talk-80-day': { cols: 80, rows: 24, look: 'day', keys: [palette, 'smoother', 300, enter, 400] },
  'list-80': { cols: 80, rows: 24, keys: [300, tab, 300] },
  'permission-80': { cols: 80, rows: 24, keys: [palette, 'conflicts', 300, enter, 700] },
  new: { keys: [300] },
  // In the world of `tests/demo/over-ssh.ts`.
  machine: { keys: [palette, 'Other computers', 300, enter, 500, enter, 400] },
  'machine-way': { look: 'day', keys: [palette, 'Other computers', 300, enter, 500, enter, 300, '\x1b[B', enter, 300] },
  palette: { keys: [300, palette, 300] },
  small: { cols: 60, rows: 20, keys: [palette, 'smoother', 300, enter, 400] },
  sixteen: { cols: 120, rows: 36, env: { TERM: 'xterm', COLORTERM: '' }, keys: [palette, 'conflicts', 300, enter, 700] },
  settings: { keys: [300, palette, 'Settings', 400, enter, 700] },
  'demo-settings': { language: 'en', keys: [300, palette, 'settings', 400, enter, 900] },
  'demo-schedule': { language: 'en', keys: [300, palette, 'schedules', 400, enter, 700, enter, 900] },
  'demo-usage': { language: 'en', keys: [300, palette, 'usage', 400, enter, 900] },
  'demo-surface': { language: 'en', keys: [300, palette, 'quicker', 400, enter, 700, palette, 'screens', 400, enter, 700, enter, 900] },
  'demo-changes': { language: 'en', keys: [300, palette, 'quicker', 400, enter, 700, '\x0f', 900, enter, 900] },
  'demo-chat': { language: 'en', keys: [300, palette, 'quicker', 400, enter, 900] },
  english: { cols: 120, rows: 36, language: 'en', keys: [palette, 'whole', 300, enter, 700] },
};

const [folder = '.', ...wanted] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const code = readFileSync(path.join(root, 'node_modules/@xterm/xterm/lib/xterm.js'), 'utf8');
const css = readFileSync(path.join(root, 'node_modules/@xterm/xterm/css/xterm.css'), 'utf8');
const faces = ['latin', 'latin-ext', 'vietnamese'].map((part) => `@font-face { font-family: "Geist Mono"; src: url(data:font/woff2;base64,${readFileSync(path.join(root, `web/styles/fonts/geist-mono-${part}.woff2`)).toString('base64')}) format("woff2"); font-weight: 100 900; }`);

for (const [name, { cols = 160, rows = 45, look = 'night', language = 'en', keys, env = {} }] of Object.entries(scenes)) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  // `WORLD`: the data folder of a core that runs, such as that of `tests/demo/world.ts`, in place of the made-up one.
  const own = process.env.WORLD;
  const home = own ?? mkdtempSync(path.join(tmpdir(), 'ct-look-'));
  const world = own ? null : await openWorld(home, { look, language });
  const page = await browser.newPage({ viewport: { width: cols * 9 + 40, height: rows * 19 + 40 }, deviceScaleFactor: 2 });
  const isDay = look === 'day';
  await page.setContent(`<style>${css}${faces.join('')} body { margin: 0; background: ${isDay ? '#fff' : '#1e1e1e'}; }</style><div id="t"></div>`);
  await page.addScriptTag({ content: code });
  await page.evaluate(async ({ cols, rows, isDay }) => {
    await document.fonts.load('13px "Geist Mono"');
    const { Terminal } = (window as any);
    const terminal = new Terminal({ cols, rows, fontFamily: '"Geist Mono", Menlo', fontSize: 13, lineHeight: 1.2, theme: isDay ? { background: '#ffffff', foreground: '#222222' } : { background: '#1e1e1e', foreground: '#dddddd' } });
    terminal.open(document.getElementById('t')!);
    Object.assign(window, { terminal, said: [] });
    terminal.onData((data: string) => (window as any).said.push(data));
  }, { cols, rows, isDay });
  const its = spawn(program, [], { cols, rows, name: env.TERM ?? 'xterm-256color', cwd: home, env: { PATH: process.env.PATH!, HOME: home, CINDERTRACK_HOME: home, COLORTERM: 'truecolor', TERM: 'xterm-256color', ...startsNothing, ...env } });
  its.onData((data) => void page.evaluate((data) => (window as any).terminal.write(data), data).catch(() => {}));
  // What the terminal answers goes back to the program, as in a real one.
  const back = setInterval(async () => { for (const data of await page.evaluate(() => (window as any).said.splice(0)).catch(() => [])) its.write(data); }, 20);
  const pause = (length: number) => new Promise((resolve) => setTimeout(resolve, length));
  await pause(700);
  for (const key of keys) typeof key === 'number' ? await pause(key) : (its.write(key), await pause(60));
  await page.locator('.xterm-screen').screenshot({ path: path.join(folder, `${name}.png`) });
  its.write('\x03\x03');
  clearInterval(back);
  await pause(100);
  its.kill();
  await page.close();
  if (world) {
    world.close();
    rmSync(home, { recursive: true, force: true });
  }
  console.log(path.join(path.resolve(folder), `${name}.png`));
}
await browser.close();
