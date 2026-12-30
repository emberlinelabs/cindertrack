// Takes the pictures of the README, the guides and the site from the made-up world: `node tests/demo/pictures.ts [name…]` (`npm run build:web` before it).
// Whatever a picture is of has to be there: what is missing is named, and no file is written for that picture.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit, type Browser, type Locator, type Page } from 'playwright-core';

import { until } from '../../core/chats/tests/world.ts';
import { asked as says, costly, evening, market, quay } from './told.ts';
import { openWorld, type World } from './world.ts';

const target = path.join(import.meta.dirname, '../../docs/pictures');

type Time = 'day' | 'night';
interface Picture {
  on: 'desk' | 'phone';
  /** Of the window; smaller than usual where the words have to be read in a picture that is shown small. */
  size?: { width: number; height: number };
  /** Only so, whatever the rest of its sheet is. */
  time?: Time;
  /** Goes there and waits for all that has to be seen. Gives back the part to take; nothing: the whole window. */
  show(page: Page, world: World): Promise<Locator | void>;
}
const chat = (page: Page, title: string) => page.getByRole('link', { name: title }).first();
/** Once it is signed in. */
const open = async (page: Page, where: string) => {
  await chat(page, 'A quicker board').waitFor();
  await page.goto(new URL(where, page.url()).href);
};
const seen = (...all: Locator[]) => Promise.all(all.map((one) => one.first().waitFor()));

/** Two windows of the size in which the README shows them. */
const near = { width: 1200, height: 780 };
const opus = { options: { model: 'opus', effort: 'medium', permission: 'auto' as const }, ownFolder: true };
/** The coals of the first page and nothing else. */
const ground = (startScene: string): Picture => ({ on: 'desk', size: { width: 1700, height: 1000 }, async show(page, world) {
  await world.ask('/api/settings', { set: { startScene } });
  await seen(page.locator(`[data-home="${startScene}"]`));
  await page.addStyleTag({ content: 'body * { visibility: hidden } .home-ground, .home-ground * { visibility: visible }' });
  await page.waitForTimeout(500);
  return page.locator('.home-ground');
} });
const inColours = (palette: string, time: Time): Picture => ({ on: 'desk', size: near, time, async show(page, world) {
  await world.ask('/api/settings', { set: { palette } });
  await parts.chat.show(page);
  await page.waitForFunction((its) => (document.documentElement.dataset.palette ?? 'cinder') === its, palette);
} });

const pictures: Record<string, Picture> = {
  question: { on: 'desk', async show(page) {
    await chat(page, 'A picture for the front page').click();
    await seen(page.getByRole('heading', { name: 'Which kite shall stand on the front page?' }), page.getByRole('button', { name: 'Dusk' }), page.getByRole('img', { name: 'Morning' }));
  } },
  goal: { on: 'desk', async show(page) {
    await chat(page, 'Seeds that get too old').click();
    await page.getByRole('link', { name: /Warn before a seed gets too old/ }).click();
    await seen(page.getByRole('button', { name: 'Commit on main and push' }), page.getByText('3 tests passed'), page.getByText('No faults found'), page.locator('.panel').getByText('Three months before a seed gets too old, its line'));
  } },
  list: { on: 'desk', async show(page) {
    const list = page.getByRole('navigation', { name: 'Chats' });
    await list.getByRole('button', { name: /2 subagents/ }).click();
    await seen(list.getByRole('link', { name: /odd-days/ }), list.getByRole('link', { name: /edited-file/ }), list.getByText('sled.svg'), list.getByRole('heading', { name: 'Awaiting decision 2' }));
    return list;
  } },
  'phone-list': { on: 'phone', async show(page) {
    await seen(chat(page, 'A picture for the front page'), page.getByText('sled.svg'), page.getByRole('heading', { name: 'Still cached 1' }));
  } },
  'phone-chat': { on: 'phone', async show(page) {
    await chat(page, 'Seeds that get too old').click();
    await seen(page.getByText('Another agent has read it'), page.getByRole('link', { name: '1 to review' }));
  } },
  new: { on: 'desk', async show(page) {
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await page.getByRole('menuitem', { name: 'paper-kites' }).click();
    await seen(page.getByText('3 files changed'));
    await page.locator('.composer textarea').fill('The captions under the kites are hard to read on a phone. Make them larger, and look at the page at 375 px.');
  } },
  commit: { on: 'desk', async show(page) {
    await chat(page, 'A quicker board').click();
    const panel = page.locator('.panel');
    await panel.getByRole('button', { name: 'Commit…' }).click();
    await panel.getByRole('textbox', { name: 'What this commit does' }).fill('perf: the board reads the timetable once');
    await seen(panel.getByText('departures.js'));
    return panel;
  } },
  settings: { on: 'desk', async show(page) {
    await open(page, '/settings/work');
    await seen(page.getByRole('heading', { name: 'Workflow' }), page.getByText('Balanced'));
  } },
  report: { on: 'desk', async show(page) {
    await open(page, '/settings/server:report');
    await page.getByRole('textbox', { name: /What happened/ }).fill('I press “Commit on main and push”. The goal says “Landing…” and stays there.');
    await page.getByRole('textbox', { name: 'Versions and log' }).fill('CinderTrack 0.1.0\nDarwin 27.3.0 arm64\nNode 26.12.1\nGit 2.54.0\nAgents: Claude 2.1.358, Codex 0.180.0');
    return page.locator('.leaf');
  } },
  // From here on each puts more chats into the list.
  permission: { on: 'desk', async show(page, world) {
    if (!world.chats().some(({ title }) => title === 'Today’s boats')) {
      const id = await world.beginChat(await world.project('harbour-board'), 'claude', says.allow, { options: { model: 'opus', effort: 'medium', permission: 'ask' } });
      await world.act({ type: 'name', chatId: id, title: 'Today’s boats' });
    }
    await chat(page, 'Today’s boats').click();
    await seen(page.getByRole('button', { name: 'Run it once' }), page.getByText('Claude says:'));
  } },
};

/** What stands only in a sheet. The last four put more chats into the list. */
const parts = {
  chat: { on: 'desk', async show(page) {
    await chat(page, 'A quicker board').click();
    await seen(page.getByRole('row', { name: 'Rows read 1,200 12' }), page.getByRole('link', { name: /The board reads fewer rows/ }), page.getByRole('region', { name: '2 things in the background' }), page.getByText("import { rowsOf } from './by-pier.js';"));
  } },
  cap: { on: 'desk', size: near, async show(page, world) {
    if (!world.goals().some(({ title }) => title === costly.title)) {
      await world.ask('/api/settings', { set: { caps: { goal: 0.05, chat: 0.2 } } });
      await world.act({ type: 'name', chatId: await world.beginChat(await world.project('harbour-board'), 'claude', costly.wish, opus), title: costly.title });
    }
    await until('a goal at its cap', () => world.goals().some(({ title, state }) => title === costly.title && state === 'needs-you'));
    await chat(page, costly.title).click();
    await seen(page.getByText('This goal has used its cap of 5% of the week. Use more, up to 7.5%?'));
    await page.addStyleTag({ content: '.chat-goals { padding: 24px 28px }' });
    return page.locator('.chat-goals');
  } },
  fence: { on: 'desk', size: near, async show(page) {
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await page.getByRole('menuitem', { name: 'paper-kites' }).click();
    const composer = page.locator('.composer');
    const fence = page.getByRole('menuitemradio', { name: /Behind a fence/ });
    await composer.getByRole('button', { name: /Ask first/ }).click();
    await page.getByText('Read only, Behind a fence').click();
    await fence.click();
    // Once more, now with the mark beside it.
    await composer.getByRole('button', { name: /Behind a fence/ }).click();
    await seen(fence);
    return page.locator('[popover]').filter({ has: fence });
  } },
  'phone-question': { on: 'phone', async show(page) {
    await chat(page, 'A picture for the front page').click();
    await seen(page.getByRole('button', { name: 'Dusk' }));
  } },
  'phone-goal': { on: 'phone', async show(page) {
    await chat(page, 'Seeds that get too old').click();
    await page.getByRole('link', { name: /Warn before a seed gets too old/ }).click();
    await seen(page.getByRole('button', { name: 'Commit on main and push' }), page.getByText('3 tests passed').filter({ visible: true }));
  } },
  land: { on: 'desk', size: near, async show(page, world) {
    const isReady = ({ title }: { title: string }) => world.goals().some((goal) => goal.title === title && goal.state === 'ready');
    if (!evening.some(isReady)) for (const { title, wish } of evening) {
      await world.act({ type: 'name', chatId: await world.beginChat(await world.project('harbour-board'), 'claude', wish, opus), title });
    }
    await until('three goals that are ready', () => evening.every(isReady));
    await open(page, '/goals');
    await page.getByRole('button', { name: 'Land all 3 in harbour-board…' }).click();
    await seen(page.getByRole('button', { name: 'Land 3 goals' }));
  } },
  together: { on: 'desk', size: near, async show(page, world) {
    if (!world.chats().some(({ title }) => title === quay.title)) {
      await world.ask('/api/settings', { set: { agentsBrowser: true } });
      await world.act({ type: 'name', chatId: await world.beginChat(await world.project('harbour-board'), 'claude', quay.wish, { options: opus.options }), title: quay.title });
      const folder = path.join(world.work, 'harbour-board');
      await until('the new page of the board', () => readFileSync(path.join(folder, 'src/page.js'), 'utf8').includes('style'));
      servers.push(spawn(process.execPath, ['src/server.js'], { cwd: folder, env: { ...process.env, PORT: new URL(quay.address).port }, stdio: 'inherit' }));
      while (!(await fetch(quay.address).then(({ ok }) => ok, () => false))) await page.waitForTimeout(50);
      world.go('quay');
    }
    await chat(page, quay.title).click();
    const letGo = page.getByRole('button', { name: 'Let me do it' });
    // It opened by itself in the first window that showed the chat, and lies behind its name in every other.
    if (!(await letGo.waitFor({ timeout: 4000 }).then(() => true, () => false))) await page.locator('.talk').getByText('localhost:4087').first().click();
    await seen(page.getByText('is the busiest hour'), letGo);
    // The word that the agent opened something goes by itself.
    await page.getByRole('button', { name: 'Undo' }).waitFor({ state: 'hidden' });
    // From the wish on, whatever came after the drawing.
    await page.mouse.move(near.width / 2, near.height / 2);
    await page.mouse.wheel(0, -5000);
    await seen(page.getByText('A market day on the quay'));
    await page.waitForTimeout(500);
  } },
  five: { on: 'desk', size: { width: 1280, height: 830 }, async show(page, world) {
    const lead = () => world.chats().find(({ title }) => title === market.title);
    if (!lead()) await world.act({ type: 'name', chatId: await world.beginChat(await world.project('harbour-board'), 'claude', market.wish, { options: opus.options }), title: market.title });
    const its = () => world.chats().filter(({ parentChatId }) => parentChatId === lead()?.id);
    await until('five subagents at work', () => its().length === 5 && its().every(({ doing, title }) => doing?.kind === (title === 'languages' ? 'read' : 'run')));
    await chat(page, market.title).click();
    const background = page.locator('.talk .background');
    const speed = background.getByRole('link', { name: /speed/ });
    if (!(await speed.isVisible())) await background.locator('.unfold').first().click();
    await speed.click();
    await seen(page.locator('.panel').getByText('Now the tests, to see'), page.locator('.talk').getByText('All five are at work'));
  } },
} satisfies Record<string, Picture>;

/** Several pictures on one ground, for the README. `html` gets them as addresses, in the order of `of`. */
interface Sheet {
  /** Day and night are both in it: one file. */
  isOne?: true;
  of: Picture[];
  size: { width: number; height: number };
  html(pictures: string[]): string;
}
const card = (src: string, style: string) => `<img class="window" src="${src}" style="${style}">`;
const phone = (src: string, style: string) => `<img class="phone" src="${src}" style="${style}">`;
const slices = [
  ...['cinder', 'cobalt', 'mauve', 'magenta'].map((palette) => inColours(palette, 'night')), ...['sakura', 'magenta', 'cobalt', 'cinder'].map((palette) => inColours(palette, 'day')),
];
const sheets: Record<string, Sheet> = {
  hero: {
    of: [ground('rift'), { ...pictures.goal!, size: near }, parts['phone-question']], size: { width: 1400, height: 900 },
    html: ([coals, desk, hand]) => `<img class="ground" src="${coals}">${card(desk!, 'left: 60px; top: 60px; width: 1200px')}${phone(hand!, 'right: 50px; bottom: -30px; width: 290px')}`,
  },
  looks: {
    isOne: true, of: slices, size: near,
    // Each covers what is left of the one before it, up to its slanted edge.
    html: (all) => all.map((src, at) => `<img class="ground" src="${src}" style="clip-path: polygon(${at === 0 ? -20 : (at * 100) / all.length + 5}% 0, 120% 0, 120% 100%, ${at === 0 ? -20 : (at * 100) / all.length - 5}% 100%)">`).join(''),
  },
  phones: {
    of: [ground('track'), pictures['phone-list']!, parts['phone-goal'], parts['phone-question']], size: { width: 1400, height: 820 },
    html: ([coals, list, goal, question]) => `<img class="ground" src="${coals}">${phone(list!, 'left: 150px; top: 90px; width: 330px')}${phone(goal!, 'left: 535px; top: 45px; width: 330px')}${phone(question!, 'left: 920px; top: 90px; width: 330px')}`,
  },
  control: {
    of: [ground('forge'), parts.fence, parts.cap], size: { width: 1400, height: 800 },
    html: ([coals, fence, cap]) => `<img class="ground" src="${coals}">${card(fence!, 'left: 110px; top: 50px; width: 530px')}${card(cap!, 'left: 700px; top: 130px; width: 600px')}`,
  },
  together: {
    of: [ground('rift'), parts.together], size: { width: 1400, height: 920 },
    html: ([coals, desk]) => `<img class="ground" src="${coals}">${card(desk!, 'left: 80px; top: 70px; width: 1240px')}`,
  },
  land: {
    of: [ground('horizon'), parts.land], size: { width: 1400, height: 720 },
    html: ([coals, desk]) => `<img class="ground" src="${coals}">${card(desk!, 'left: 80px; top: 70px; width: 1240px')}`,
  },
  five: {
    of: [ground('forge'), parts.five], size: { width: 1400, height: 920 },
    html: ([coals, desk]) => `<img class="ground" src="${coals}">${card(desk!, 'left: 80px; top: 60px; width: 1240px')}`,
  },
};

/** A quarter of the size of a PNG, and every browser and GitHub show it. */
async function asWebp(tool: Page, png: Buffer): Promise<Buffer> {
  const text = await tool.evaluate(async (from) => {
    const picture = await createImageBitmap(await (await fetch(from)).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
    return canvas.toDataURL('image/webp', 0.82);
  }, `data:image/png;base64,${png.toString('base64')}`);
  return Buffer.from(text.split(',')[1]!, 'base64');
}

const sheetStyle = `
  body { margin: 0; overflow: hidden; border-radius: 20px; position: relative; height: 100vh; background: light-dark(#f4efe9, #0b0908) }
  .ground { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover }
  .window, .phone { position: absolute; box-shadow: 0 0 0 1px light-dark(#0002, #fff2), 0 30px 80px light-dark(#3a1c0a55, #000c) }
  .window { border-radius: 14px }
  .phone { border-radius: 46px; border: 9px solid #15110f; box-sizing: border-box; padding-top: 26px }`;

const asked = process.argv.slice(2);
const names = [...Object.keys(pictures), ...Object.keys(sheets)];
const unknown = asked.filter((name) => !names.includes(name));
if (unknown.length > 0) throw new Error(`There is no picture ${unknown.join(', ')}, only ${names.join(', ')}`);
const failed: string[] = [];
const servers: ChildProcess[] = [];
const world = await openWorld(mkdtempSync(path.join(tmpdir(), 'ct-pictures-')), { more: true });
const browsers: Browser[] = [];
try {
  const chrome = await chromium.launch({ channel: 'chrome' });
  browsers.push(chrome);
  const safari = await webkit.launch();
  browsers.push(safari);
  const tool = await chrome.newPage();
  mkdirSync(target, { recursive: true });
  /** One picture as a PNG. */
  async function take({ on, show, size, time }: Picture, its: Time): Promise<Buffer> {
    const context = await (on === 'desk' ? chrome : safari).newContext({
      ...(on === 'desk' ? { viewport: size ?? { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
      // Without motion the light of a fuse stands still, and two runs give the same picture.
      deviceScaleFactor: 2, locale: 'en-US', colorScheme: (time ?? its) === 'day' ? 'light' : 'dark', reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      await page.goto(await world.linkTo());
      const part = await show(page, world);
      await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.images].every((image) => image.complete && image.naturalWidth > 0) && !/Reading…|Loading…/.test(document.body.innerText));
      // The mark of the focus and of the mouse belongs to nobody who looks at a picture.
      await page.mouse.move(0, 0);
      await page.evaluate(() => Promise.all(document.getAnimations().filter((one) => one.timeline === document.timeline && one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))));
      return await (part ?? page).screenshot();
    } finally {
      await context.close();
      await world.ask('/api/settings', { set: { palette: 'cinder', startScene: 'forge' } });
    }
  }
  async function lay({ of, size, html }: Sheet, time: Time): Promise<Buffer> {
    const parts: string[] = [];
    for (const one of of) parts.push(`data:image/png;base64,${(await take(one, time)).toString('base64')}`);
    const page = await chrome.newPage({ viewport: size, deviceScaleFactor: 1.6, colorScheme: time === 'day' ? 'light' : 'dark' });
    await page.setContent(`<style>:root { color-scheme: light dark; background: transparent }${sheetStyle}</style>${html(parts)}`);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
    // Above the page of a phone stands its clock, on the colour of the page.
    await page.evaluate(() => document.querySelectorAll<HTMLImageElement>('.phone').forEach((phone) => {
      const dot = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!;
      dot.drawImage(phone, 0, 0);
      phone.style.background = `rgb(${[...dot.getImageData(0, 0, 1, 1).data.slice(0, 3)].join()})`;
    }));
    const png = await page.screenshot({ omitBackground: true });
    await page.close();
    return png;
  }
  for (const name of names) {
    if (asked.length > 0 && !asked.includes(name)) continue;
    for (const time of sheets[name]?.isOne ? (['day'] as const) : (['day', 'night'] as const)) {
      const its = sheets[name]?.isOne ? name : `${name}-${time}`;
      try {
        const data = await asWebp(tool, await (name in sheets ? lay(sheets[name]!, time) : take(pictures[name]!, time)));
        const file = path.join(target, `${its}.webp`);
        writeFileSync(file, data);
        console.log(`${file}  ${Math.round(data.length / 1024)} KB`);
      } catch (error) {
        failed.push(its);
        console.error(`The picture ${its} was not taken: ${(error as Error).message}`);
      }
    }
  }
} finally {
  servers.forEach((server) => server.kill());
  await Promise.all(browsers.map((browser) => browser.close()));
  await world.stop();
}
if (failed.length > 0) {
  console.error(`Not taken: ${failed.join(', ')}`);
  process.exitCode = 1;
}
