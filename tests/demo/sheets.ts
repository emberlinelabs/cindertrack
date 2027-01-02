// The whole app on sheets of pictures, to be looked at before a release, and what a machine finds wrong in it (`npm run build:web` before it):
//   node tests/demo/sheets.ts looks|settings|palettes|languages|fonts|scenes [screens=list,goals] [languages=he,de] [layouts=beside] [widths=390]
//     [looks=night] [palettes=rain] [shapes=affect] [sizes=large] [drawings=line] [across=2] [to=<folder>]
// Every name keeps only those of the set, or looks at the set in one it does not have, such as `layouts=track`; with `all` for the set it is each with each. The sheets, each picture of them and `<set>.txt` with the
// faults go to `to`, by default a folder among the temporary ones.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, devices, webkit, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { languages, type Language } from '../../protocol/languages.ts';
import { PaletteSchema } from '../../protocol/services.ts';
import { openAccounts } from './accounts.ts';
import { faultsIn, isNoFault, wordsFor } from './faults.ts';
import { openOverSsh } from './over-ssh.ts';
import { makeChat, openFull, scenes, screens, type Known } from './screens.ts';
import { openWorld, type World } from './world.ts';

interface Shot { screen: string; layout: string; width: string; look: string; palette: string; shape: string; language: string; size: string; fonts: string; scene: string; drawing: string }

const plain: Shot = { screen: 'list', layout: 'inline', width: '1440', look: 'night', palette: 'cinder', shape: 'cinder', language: 'en', size: 'normal', fonts: 'ours', scene: 'none', drawing: 'coal' };
const layouts = ['inline', 'beside'];
const widths = ['1440', '1024', '390'];
/** A phone, in WebKit. */
const isNarrow = (width: string) => Number(width) < 600;
const looks = ['night', 'day'];
const palettes: string[] = PaletteSchema.options;
const tongues: string[] = Object.keys(languages);
/** For the app, the talk and code. */
const fonts: Record<string, [string, string, string]> = { ours: ['', '', ''], hanken: ['hanken-grotesk', '', 'reddit-mono'], system: ['system', '', 'system-mono'], google: ['geist', 'system', 'google-sans-code'] };
const usual = Object.keys(screens).filter((name) => !name.startsWith('settings-'));

/** Each of these with each. */
const each = (axes: Partial<Record<keyof Shot, string[]>>): Shot[] =>
  Object.entries(axes).reduce<Shot[]>((all, [name, values]) => all.flatMap((shot) => values.map((value) => ({ ...shot, [name]: value }))), [plain]);
/** Every screen in both layouts, all widths and both lights, without each of them with each. */
const views: [string, string, string][] = [['inline', '1440', 'night'], ['beside', '1440', 'day'], ['beside', '1024', 'night'], ['inline', '1024', 'day'], ['inline', '390', 'day'], ['beside', '390', 'night']];
const seenIn = (names: string[], some = views) => some.flatMap(([layout, width, look]) => each({ screen: names, layout: [layout], width: [width], look: [look] }));

const sets: Record<string, () => Shot[]> = {
  looks: () => seenIn(usual),
  settings: () => seenIn(Object.keys(screens).filter((name) => name.startsWith('settings-')), [views[0]!, views[1]!, views[4]!, views[5]!]),
  palettes: () => each({ palette: palettes, look: looks, screen: ['working', 'goal-ready', 'difference', 'statistics', 'permission'] }).map((shot, at) => ({ ...shot, layout: layouts[at % 2]! })),
  languages: () => [['beside', '1440', 'day'], ['inline', '390', 'night']].flatMap(([layout, width, look]) => each({ layout: [layout!], width: [width!], look: [look!], language: tongues, screen: ['working', 'goal-ready', 'permission', 'schedule-new', 'statistics', 'settings-work', 'settings-look', 'credits', 'changes', 'all'] })),
  fonts: () => ['1440', '390'].flatMap((width) => each({ width: [width], fonts: Object.keys(fonts), size: ['small', 'large'], screen: ['working', 'goal-ready', 'difference', 'settings-look'] })),
  scenes: () => seenIn(['new'], [views[0]!, views[1]!, views[4]!, views[5]!]).flatMap((shot) => scenes.map((scene) => ({ ...shot, scene }))),
  all: () => each({ width: widths, language: tongues, layout: layouts, look: looks, palette: palettes, size: ['small', 'normal', 'large'], fonts: Object.keys(fonts), scene: scenes, screen: Object.keys(screens) }),
};

const [set = '', ...rest] = process.argv.slice(2);
const more = Object.fromEntries(rest.map((one) => one.split('=')) as [string, string][]);
if (!sets[set]) throw new Error(`usage: node tests/demo/sheets.ts ${Object.keys(sets).join('|')} [screens=…] [languages=…] …`);
let shots = sets[set]();
for (const [name, values] of Object.entries(more)) {
  if (name === 'to' || name === 'across') continue;
  const axis = (name === 'fonts' ? name : name.replace(/s$/, '')) as keyof Shot;
  if (!(axis in plain)) throw new Error(`There is no "${name}"`);
  const wanted = values.split(',');
  // One that is not in the set: then the set is looked at in it.
  const unknown = wanted.filter((value) => !shots.some((shot) => shot[axis] === value));
  shots = unknown.length > 0 ? [...new Map(shots.flatMap((shot) => wanted.map((value) => ({ ...shot, [axis]: value }))).map((shot) => [JSON.stringify(shot), shot])).values()] : shots.filter((shot) => wanted.includes(shot[axis]));
}
shots = shots.filter(({ screen, width }) => screens[screen]?.only !== (isNarrow(width) ? 'desk' : 'phone'));
const unknown = shots.find(({ screen }) => !screens[screen]);
if (unknown || shots.length === 0) throw new Error(unknown ? `There is no screen "${unknown.screen}", only ${Object.keys(screens).join(', ')}` : 'Nothing is left of the set');
// What costs the most to change comes first: another browser, then a language the core has to write in.
const order: (keyof Shot)[] = ['width', 'language', 'layout', 'fonts', 'size', 'scene'];
shots = shots.toSorted((a, b) => order.reduce((so, axis) => so || a[axis].localeCompare(b[axis]), 0));

const to = path.resolve(more.to ?? mkdtempSync(path.join(tmpdir(), 'ct-sheets-')));
mkdirSync(path.join(to, 'pictures'), { recursive: true });
const nameOf = (shot: Shot) => [shot.screen, ...(Object.keys(plain) as (keyof Shot)[]).filter((axis) => axis !== 'screen' && (['layout', 'width', 'look'].includes(axis) || shot[axis] !== plain[axis])).map((axis) => shot[axis])].join(' ');
const heightOf = (width: string) => (isNarrow(width) ? 844 : width === '1024' ? 720 : 900);

const known = await openFull(mkdtempSync(path.join(tmpdir(), 'ct-sheets-world-')));
let bare = null as World | null;
let shop = null as Awaited<ReturnType<typeof openOverSsh>> | null;
let agy = null as Known | null;
let browser = null as Browser | null;
let context = null as BrowserContext | null;
let page!: Page;
let where = '';
let made = '';
const faults: string[] = [];
const taken: { name: string; file: string; width: string }[] = [];
let troubles: string[] = [];

async function wearIt(shot: Shot, world: World): Promise<void> {
  const [app, talk, code] = fonts[shot.fonts]!;
  await world.ask('/api/settings', { set: { language: shot.language, layout: shot.layout, colours: shot.look, palette: shot.palette, shape: shot.shape, startScene: shot.scene, agentsDrawn: shot.drawing, 'text-size': shot.size, 'font-app': app, 'font-talk': talk, 'font-code': code } });
}

/** A page of this width in this world; `out`: one that is not let in. */
async function pageFor(shot: Shot, world: World, isIn: boolean): Promise<Page> {
  const isPhone = isNarrow(shot.width);
  const wanted = `${isPhone} ${shot.width} ${world.address} ${isIn} ${isIn ? '' : `${shot.language} ${shot.look}`}`;
  if (where === wanted) return page;
  await context?.close();
  const kind = isPhone ? webkit : chromium;
  if (browser?.browserType().name() !== kind.name()) {
    await browser?.close();
    browser = isPhone ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  }
  context = await browser.newContext({
    ...(isPhone && devices['iPhone 13']), viewport: { width: Number(shot.width), height: heightOf(shot.width) }, deviceScaleFactor: isPhone ? 2 : 1,
    locale: shot.language, colorScheme: shot.look === 'day' ? 'light' : 'dark', reducedMotion: 'reduce',
    // Once it runs, WebKit asks past the answers that a screen puts in the place of the real ones.
    serviceWorkers: 'block',
  });
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', ({ message }) => { if (!isNoFault(message)) troubles.push(`error  ${message}`); });
  page.on('console', (line) => { if (line.type() === 'error' && !line.text().startsWith('Failed to load')) troubles.push(`console  ${line.text().slice(0, 200)}`); });
  page.on('response', (answer) => { if (answer.status() >= 400) troubles.push(`answer ${answer.status()}  ${answer.request().method()} ${new URL(answer.url()).pathname}`); });
  if (isIn) {
    await page.goto(await world.linkTo());
    // An iPhone is told of the Home Screen before it signs in by a link.
    if (isPhone) await page.locator('.sign-in .code-shown ~ button').click();
    await page.waitForFunction(() => document.querySelector('#root > *') && !document.querySelector('.sign-in'));
  }
  where = wanted;
  return page;
}

/** Until nothing moves, loads or is on its way. */
async function settle(): Promise<void> {
  // One page asks again and again, and is looked at all the same.
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {});
  await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.images].every((image) => image.complete));
  await page.evaluate(() => Promise.all(document.getAnimations().filter((one) => one.timeline === document.timeline && one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))));
}

async function take(shot: Shot): Promise<void> {
  const screen = screens[shot.screen]!;
  const name = nameOf(shot);
  troubles = [];
  if (screen.how === 'bare') bare ??= await openWorld(mkdtempSync(path.join(tmpdir(), 'ct-sheets-bare-')), { bare: true });
  if (screen.how === 'ssh') shop ??= await openOverSsh(mkdtempSync('/tmp/ct-sheets-ssh-'));
  if (screen.how === 'accounts') agy ??= await openAccounts(mkdtempSync(path.join(tmpdir(), 'ct-sheets-accounts-')));
  const its = screen.how === 'ssh' ? shop! : screen.how === 'accounts' ? agy! : known;
  const world = screen.how === 'bare' ? bare! : its.world;
  await wearIt(shot, world);
  if (screen.isMade && made !== shot.language) {
    await makeChat(known, 'Opening times for the winter', screen.isMade);
    made = shot.language;
  }
  const height = heightOf(shot.width);
  await pageFor(shot, world, screen.how !== 'out');
  await page.setViewportSize({ width: Number(shot.width), height });
  await page.goto(world.address + screen.at(its));
  if (screen.waits) await page.locator(screen.waits).filter({ visible: true }).first().waitFor();
  await settle();
  if (screen.then) { await screen.then(page, its); await settle(); }
  if (screen.how === 'away') {
    await world.kill('SIGTERM');
    // It says so only after a moment, for a short break is nobody's concern.
    await page.waitForTimeout(4_000);
  }
  // What a press brought may fill itself only now: it grows until nothing is left to scroll to.
  for (let high = 0; screen.isTall && high < 3200;) {
    const all = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].filter((one) => /auto|scroll/.test(getComputedStyle(one).overflowY) && one.clientWidth > innerWidth / 3).map((one) => innerHeight + one.scrollHeight - one.clientHeight), innerHeight));
    if (all === high) break;
    high = Math.min(all, 3200);
    await page.setViewportSize({ width: Number(shot.width), height: high });
    await settle();
  }
  await page.mouse.move(0, 0);
  const file = path.join(to, 'pictures', `${name.replaceAll(' ', '-')}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
  taken.push({ name, file, width: shot.width });
  let faulty = await page.evaluate(faultsIn, { isPhone: isNarrow(shot.width), ...wordsFor(shot.language as Language) });
  // While it is away it cannot answer, and nobody is let in without a code.
  if (!screen.how || screen.how === 'ssh' || screen.how === 'accounts') faulty.push(...new Set(troubles));
  // The list and the panel are dimmed then on purpose: what one sees in them is old.
  if (screen.how === 'away') faulty = faulty.filter((one) => !one.startsWith('contrast'));
  if (faulty.length > 0) faults.push(`${name}\n${faulty.map((one) => `  ${one}`).join('\n')}`);
  if (screen.how === 'away') await world.begin();
}

/** Lays the pictures of one width side by side, each under its name. */
async function lay(): Promise<void> {
  const chrome = browser?.browserType().name() === 'chromium' ? browser : await chromium.launch({ channel: 'chrome' });
  const desk = await chrome!.newPage({ viewport: { width: 1600, height: 100 } });
  for (const width of new Set(taken.map((one) => one.width))) {
    const its = taken.filter((one) => one.width === width);
    const across = Number(more.across ?? (isNarrow(width) ? 4 : 2));
    const count = isNarrow(width) ? across : across * 2;
    for (let at = 0; at < its.length; at += count) {
      const cells = its.slice(at, at + count).map(({ name, file }) => `<figure><figcaption>${name}</figcaption><img src="data:image/jpeg;base64,${readFileSync(file).toString('base64')}"></figure>`);
      await desk.setContent(`<style>body{margin:0;padding:8px;background:#777;display:grid;grid-template-columns:repeat(${across},1fr);gap:8px;font:14px system-ui}figure{margin:0}figcaption{color:#fff}img{width:100%;display:block}</style>${cells.join('')}`);
      await desk.screenshot({ path: path.join(to, `${set}-${width}-${String(at / count + 1).padStart(2, '0')}.jpg`), type: 'jpeg', quality: 88, fullPage: true });
    }
  }
  if (chrome !== browser) await chrome!.close();
}

/** Whatever it has started ends with it. */
async function end(): Promise<void> {
  await browser?.close().catch(() => {});
  await bare?.stop();
  await shop?.stop();
  await agy?.world.stop();
  await known.world.stop();
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void end().finally(() => process.exit(1)));

const began = performance.now();
try {
  let missed = 0;
  for (const shot of shots) {
    try {
      await take(shot);
      missed = 0;
    } catch (error) {
      // Five one after the other: then it is not the screens.
      if (++missed === 5) throw error;
      faults.push(`${nameOf(shot)}\n  not taken  ${(error as Error).message.split('\n').slice(0, 3).join(' ')}`);
      if (process.env.DEBUG) await page.screenshot({ path: path.join(to, `not-${nameOf(shot).replaceAll(' ', '-')}.jpg`), type: 'jpeg' }).catch(() => {});
    }
  }
  await lay();
} finally {
  await end();
}
const list = path.join(to, `${set}.txt`);
writeFileSync(list, `${faults.join('\n\n')}\n`);
console.log(`${taken.length} of ${shots.length} pictures in ${Math.round((performance.now() - began) / 1000)} s, ${faults.length} with something to look at: ${list}`);
if (taken.length < shots.length) process.exitCode = 1;
